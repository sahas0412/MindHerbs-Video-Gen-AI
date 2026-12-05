import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import {
  GHIBLI_STYLE_LABEL,
  GHIBLI_STYLE_PROMPT,
  type AspectRatio,
  type GeneratedStoryResponse,
  type MotionEffect,
  type OutputMode,
  type SceneItem,
} from "@/lib/types";
import {
  buildPollinationsImageUrl,
  createRandomSeed,
} from "@/lib/pollinations";
import {
  fetchWithTimeout,
  getOrderedKeyPool,
  markKeyCooldown,
} from "@/lib/keyPool";

export const maxDuration = 60;

const MOTION_EFFECTS = [
  "sparkles",
  "lanterns",
  "rain",
  "leaves",
  "dust",
] as const;

const requestSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(3, "Please enter a story idea of at least 3 characters.")
    .max(1000, "Prompt is too long. Please keep it under 1000 characters."),
  outputMode: z.enum(["video", "images"]).default("video"),
  aspectRatio: z.enum(["16:9", "9:16"]).default("16:9"),
});

const llmOutputSchema = z.object({
  title: z.string().min(1),
  characterBible: z.string().min(1),
  scenes: z
    .array(
      z.object({
        sceneNumber: z.number().int(),
        narration: z.string().min(1),
        imagePrompt: z.string().min(1),
        motionEffect: z.enum(MOTION_EFFECTS).default("leaves"),
      })
    )
    .length(4),
});

const storyboardJsonSchema = {
  type: "object",
  properties: {
    title: {
      type: "string",
      description:
        "A concise 3-to-6 word English title for the Studio Ghibli animated film.",
    },
    characterBible: {
      type: "string",
      description:
        "Immutable visual character sheet (12-18 words): exact hair color & hairstyle, eye color, specific outfit colors & accessories, age, and species/build.",
    },
    scenes: {
      type: "array",
      minItems: 4,
      maxItems: 4,
      description:
        "Exactly 4 sequential scenes forming a cohesive story arc: opening, discovery, climax, and heartwarming resolution.",
      items: {
        type: "object",
        properties: {
          sceneNumber: {
            type: "integer",
            description: "Scene index from 1 to 4.",
          },
          narration: {
            type: "string",
            description:
              "One natural, vivid English voiceover sentence (10-18 words) describing a concrete visible moment.",
          },
          imagePrompt: {
            type: "string",
            description:
              "A clear 22-to-36 word scene action, camera angle, lighting, and lush setting matching narration directly, without duplicating style tags or text.",
          },
          motionEffect: {
            type: "string",
            enum: ["sparkles", "lanterns", "rain", "leaves", "dust"],
            description:
              "Best Ghibli atmospheric motion particle layer for this scene.",
          },
        },
        required: ["sceneNumber", "narration", "imagePrompt", "motionEffect"],
      },
    },
  },
  required: ["title", "characterBible", "scenes"],
};

const GEMINI_STORY_MODELS = [
  "gemini-4-hydrogen",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
];

function buildConsistentGhibliPrompt(
  characterBible: string,
  sceneActionPrompt: string
): string {
  const cleanBible = characterBible.replace(/\s+/g, " ").trim();
  let cleanAction = sceneActionPrompt.replace(/\s+/g, " ").trim();

  // Avoid duplicating the bible if the LLM already started with it verbatim
  if (cleanAction.toLowerCase().startsWith(cleanBible.toLowerCase())) {
    cleanAction = cleanAction.slice(cleanBible.length).replace(/^[,.\s]+/, "");
  }

  return `${cleanBible}, ${cleanAction}, ${GHIBLI_STYLE_PROMPT}`.slice(0, 440);
}

function buildSystemInstruction(aspectRatio: AspectRatio): string {
  const framing =
    aspectRatio === "9:16"
      ? "vertical 9:16 portrait composition"
      : "wide 16:9 widescreen cinematic framing";

  return [
    "You are an acclaimed Studio Ghibli animation director and storyboard writer.",
    "STRICT CHARACTER CONSISTENCY & VISUAL GROUNDING RULES:",
    "1. First create `characterBible`: an immutable 12-to-18 word visual character sheet specifying exact hair color & style, eye color, specific outfit colors & accessories, age, and species/build.",
    "2. Write 4 sequential `scenes` forming a clear narrative arc (introduction, discovery, climax, gentle resolution).",
    "3. Each `narration` must be 1 vivid, natural English sentence (10-18 words) describing a concrete visual moment.",
    `4. Each \`imagePrompt\` (22-36 words) must depict the exact action, props, and setting spoken in \`narration\`, using ${framing}. Do NOT invent unrelated objects.`,
    "5. Output strict JSON matching { title, characterBible, scenes: [{ sceneNumber, narration, imagePrompt, motionEffect }] }.",
  ].join("\n");
}

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start !== -1 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    throw new Error("Invalid JSON output");
  }
}

async function tryGeminiStoryPool(
  systemInstruction: string,
  userPrompt: string
): Promise<{
  data: z.infer<typeof llmOutputSchema>;
  modelUsed: string;
} | null> {
  const keys = getOrderedKeyPool("gemini", process.env.GEMINI_API_KEY);
  if (keys.length === 0) return null;

  for (const apiKey of keys) {
    const client = new GoogleGenAI({ apiKey });

    for (const model of GEMINI_STORY_MODELS) {
      try {
        const interaction = await client.interactions.create(
          {
            model,
            system_instruction: systemInstruction,
            input: userPrompt,
            store: false,
            ...(model !== "gemini-3.1-flash-lite"
              ? { generation_config: { thinking_level: "low" } }
              : {}),
            response_format: {
              type: "text",
              mime_type: "application/json",
              schema: storyboardJsonSchema,
            },
          },
          {
            timeout_ms: 12_000,
            retries: { strategy: "none" },
          }
        );

        const rawText = interaction.output_text?.trim();
        if (!rawText) continue;

        const parsed = llmOutputSchema.safeParse(extractJsonObject(rawText));
        if (parsed.success) {
          return { data: parsed.data, modelUsed: model };
        }
      } catch (err: unknown) {
        const status =
          typeof err === "object" &&
          err !== null &&
          "status" in err &&
          typeof (err as { status: unknown }).status === "number"
            ? (err as { status: number }).status
            : 500;
        if (status === 429 || status === 401 || status === 403) {
          markKeyCooldown("gemini", apiKey, status === 429 ? 120_000 : 300_000);
          break;
        }
      }
    }
  }

  return null;
}

async function tryOpenAiCompatibleStoryPool(
  provider: "groq" | "openrouter",
  endpoint: string,
  model: string,
  rawKeys: string | undefined,
  systemInstruction: string,
  userPrompt: string
): Promise<{
  data: z.infer<typeof llmOutputSchema>;
  modelUsed: string;
} | null> {
  const keys = getOrderedKeyPool(provider, rawKeys);
  if (keys.length === 0) return null;

  for (const apiKey of keys) {
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      };
      if (provider === "openrouter") {
        headers["HTTP-Referer"] = "https://mindherbs-ai-video.vercel.app";
        headers["X-Title"] = "MindHerbs AI Video Generator";
      }

      const res = await fetchWithTimeout(
        endpoint,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            model,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: systemInstruction },
              {
                role: "user",
                content: `${userPrompt}\n\nRespond ONLY with valid JSON containing title, characterBible, and 4 scenes.`,
              },
            ],
            temperature: 0.7,
          }),
        },
        12_000
      );

      if (!res.ok) {
        if (res.status === 429 || res.status === 401 || res.status === 403) {
          markKeyCooldown(provider, apiKey, 120_000);
        }
        continue;
      }

      const payload = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = payload.choices?.[0]?.message?.content;
      if (!content) continue;

      const parsed = llmOutputSchema.safeParse(extractJsonObject(content));
      if (parsed.success) {
        return { data: parsed.data, modelUsed: `${provider}:${model}` };
      }
    } catch {
      markKeyCooldown(provider, apiKey, 45_000);
    }
  }

  return null;
}

function buildLocalGhibliFallback(
  userIdea: string,
  aspectRatio: AspectRatio
): z.infer<typeof llmOutputSchema> {
  const cleanIdea = userIdea.replace(/\s+/g, " ").trim();
  const shortSubject = cleanIdea.split(/[.!?]/)[0].slice(0, 72);
  const framing =
    aspectRatio === "9:16" ? "vertical portrait framing" : "wide panoramic framing";

  const characterBible =
    "A spirited young traveler with warm chestnut hair, bright amber eyes, wearing a mossy green hooded cloak and leather satchel";

  return {
    title: "Whispers Over Sunlit Hills",
    characterBible,
    scenes: [
      {
        sceneNumber: 1,
        narration: `At dawn, our traveler set out across emerald hills inspired by ${shortSubject}.`,
        imagePrompt: `standing on a breezy emerald hillside overlooking a misty valley at sunrise, wind rippling cloak, ${framing}`,
        motionEffect: "leaves",
      },
      {
        sceneNumber: 2,
        narration:
          "Along a moss-covered stone path, glowing spirits drifted gently beside ancient whispering trees.",
        imagePrompt: `walking past towering moss-covered cedar trees and glowing forest wisps along a dappled stone path, ${framing}`,
        motionEffect: "sparkles",
      },
      {
        sceneNumber: 3,
        narration:
          "Beneath warm paper lanterns, the journey reached a magical moment of wonder and discovery.",
        imagePrompt: `pausing in awe beneath warm floating golden lanterns beside a clear stream reflecting clouds, ${framing}`,
        motionEffect: "lanterns",
      },
      {
        sceneNumber: 4,
        narration:
          "As twilight painted the sky in amber and violet, peace settled softly across the valley.",
        imagePrompt: `smiling peacefully while watching drifting sunlit clouds over a serene village at golden twilight, ${framing}`,
        motionEffect: "dust",
      },
    ],
  };
}

export async function POST(request: Request) {
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Please provide a valid story prompt." },
        { status: 400 }
      );
    }

    const parsedRequest = requestSchema.safeParse(body);
    if (!parsedRequest.success) {
      const firstIssue =
        parsedRequest.error.issues[0]?.message ?? "Please enter a story idea.";
      return NextResponse.json({ error: firstIssue }, { status: 400 });
    }

    const { prompt, outputMode, aspectRatio } = parsedRequest.data;
    const systemInstruction = buildSystemInstruction(aspectRatio);
    const userPrompt = [
      `Story premise: "${prompt}"`,
      `Target aesthetic: Studio Ghibli Anime (${aspectRatio})`,
      "Return clean JSON matching the schema with title, characterBible, and 4 scenes.",
    ].join("\n");

    // Zero-error multi-provider waterfall: Gemini -> Groq -> OpenRouter -> Local Template
    let result = await tryGeminiStoryPool(systemInstruction, userPrompt);

    if (!result) {
      result = await tryOpenAiCompatibleStoryPool(
        "groq",
        "https://api.groq.com/openai/v1/chat/completions",
        "llama-3.3-70b-versatile",
        process.env.GROQ_API_KEY,
        systemInstruction,
        userPrompt
      );
    }

    if (!result) {
      result = await tryOpenAiCompatibleStoryPool(
        "openrouter",
        "https://openrouter.ai/api/v1/chat/completions",
        "meta-llama/llama-3.3-70b-instruct:free",
        process.env.OPENROUTER_API_KEY,
        systemInstruction,
        userPrompt
      );
    }

    const finalStory = result
      ? result.data
      : buildLocalGhibliFallback(prompt, aspectRatio);
    const modelUsed = result ? result.modelUsed : "ghibli-local-director";

    const characterSeed = createRandomSeed();
    const characterBible = finalStory.characterBible.trim();

    const scenes: SceneItem[] = finalStory.scenes
      .slice()
      .sort((a, b) => a.sceneNumber - b.sceneNumber)
      .map((scene, index) => {
        const sceneNumber = index + 1;
        const fullPrompt = buildConsistentGhibliPrompt(
          characterBible,
          scene.imagePrompt
        );

        return {
          sceneNumber,
          narration: scene.narration.trim(),
          imagePrompt: fullPrompt,
          motionEffect: scene.motionEffect as MotionEffect,
          seed: characterSeed,
          imageUrl: buildPollinationsImageUrl(
            fullPrompt,
            characterSeed,
            aspectRatio
          ),
        };
      });

    const responsePayload: GeneratedStoryResponse = {
      title: finalStory.title.trim(),
      style: GHIBLI_STYLE_LABEL,
      outputMode: outputMode as OutputMode,
      aspectRatio: aspectRatio as AspectRatio,
      characterBible,
      characterSeed,
      scenes,
      modelUsed,
    };

    return NextResponse.json(responsePayload, { status: 200 });
  } catch (err) {
    console.warn("[/api/generate] Falling back to local template:", err);

    const fallbackSeed = createRandomSeed();
    const fallback = buildLocalGhibliFallback("magical journey", "16:9");
    const scenes: SceneItem[] = fallback.scenes.map((scene, idx) => {
      const fullPrompt = buildConsistentGhibliPrompt(
        fallback.characterBible,
        scene.imagePrompt
      );
      return {
        sceneNumber: idx + 1,
        narration: scene.narration,
        imagePrompt: fullPrompt,
        motionEffect: scene.motionEffect,
        seed: fallbackSeed,
        imageUrl: buildPollinationsImageUrl(fullPrompt, fallbackSeed, "16:9"),
      };
    });

    return NextResponse.json(
      {
        title: fallback.title,
        style: GHIBLI_STYLE_LABEL,
        outputMode: "video",
        aspectRatio: "16:9",
        characterBible: fallback.characterBible,
        characterSeed: fallbackSeed,
        scenes,
        modelUsed: "ghibli-local-director",
      } satisfies GeneratedStoryResponse,
      { status: 200 }
    );
  }
}
