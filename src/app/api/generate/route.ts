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
    .min(1)
    .max(4),
});

const storyboardJsonSchema = {
  type: "object",
  properties: {
    title: {
      type: "string",
      description:
        "A concise 3-to-6 word English title matching the user's exact idea.",
    },
    characterBible: {
      type: "string",
      description:
        "Concise visual appearance anchor preserving EVERY subject, color, prop, and detail requested by the user (10-22 words).",
    },
    scenes: {
      type: "array",
      minItems: 1,
      maxItems: 1,
      description:
        "Exactly 1 unified, ultra-detailed centerpiece scene faithful 100% to the user prompt.",
      items: {
        type: "object",
        properties: {
          sceneNumber: {
            type: "integer",
            description: "Scene index, always 1.",
          },
          narration: {
            type: "string",
            description:
              "One vivid, natural English narration sentence (10-18 words) describing this exact scene.",
          },
          imagePrompt: {
            type: "string",
            description:
              "Rich 25-to-50 word visual & physical-motion prompt preserving EVERY object, creature, action, clothing, camera framing, and atmosphere described by the user, with dynamic motion verbs for animation.",
          },
          motionEffect: {
            type: "string",
            enum: ["sparkles", "lanterns", "rain", "leaves", "dust"],
            description:
              "Best Ghibli atmospheric particle layer matching the scene.",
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
  if (cleanAction.toLowerCase().startsWith(cleanBible.slice(0, 24).toLowerCase())) {
    cleanAction = cleanAction.slice(cleanBible.length).replace(/^[,.\s]+/, "");
  }

  return `${cleanBible}, ${cleanAction}, ${GHIBLI_STYLE_PROMPT}`.slice(0, 560);
}

function buildSystemInstruction(
  aspectRatio: AspectRatio,
  outputMode: OutputMode
): string {
  const framing =
    aspectRatio === "9:16"
      ? "vertical 9:16 portrait composition"
      : "wide 16:9 widescreen cinematic framing";

  const motionRule =
    outputMode === "video"
      ? "Include explicit physical animation & camera action (characters actively moving, hair/clothes blowing in the wind, ambient foliage/water/clouds moving, smooth cinematic camera drift)."
      : "Focus on rich, crystal-clear visual composition, sharp silhouettes, clean anatomy, atmospheric lighting, and hand-painted Studio Ghibli background depth.";

  return [
    "You are a master Studio Ghibli film director and visual prompt engineer.",
    "STRICT FIDELITY & SINGLE-MASTERPIECE RULES:",
    "1. Preserve EVERY exact subject, creature, outfit, color, prop, mood, and setting mentioned in the user prompt. NEVER swap or invent unrelated characters or objects.",
    "2. Create `characterBible`: a concise visual anchor locking the exact appearance of the main subject(s) in the user's request.",
    `3. Write EXACTLY 1 unified centerpiece scene (\`scenes\` array with 1 item, sceneNumber=1) tailored to ${framing}.`,
    `4. ${motionRule}`,
    "5. `narration` must be 1 natural, expressive English sentence (10-18 words) describing the scene.",
    "6. Output strict JSON matching { title, characterBible, scenes: [{ sceneNumber, narration, imagePrompt, motionEffect }] }.",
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
  outputMode: OutputMode,
  aspectRatio: AspectRatio
): z.infer<typeof llmOutputSchema> {
  const cleanIdea = userIdea.replace(/\s+/g, " ").trim();
  const shortSubject = cleanIdea.slice(0, 140);
  const framing =
    aspectRatio === "9:16" ? "vertical 9:16 portrait framing" : "wide 16:9 cinematic framing";

  const motionSuffix =
    outputMode === "video"
      ? "smooth lively movement, gentle wind swaying hair and foliage, drifting clouds, fluid camera motion"
      : "crisp hand-painted detail, expressive character anatomy, golden sunlight, lush background depth";

  const characterBible = shortSubject;
  const titleWords = cleanIdea
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .slice(0, 5)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");

  return {
    title: titleWords || "Studio Ghibli Creation",
    characterBible,
    scenes: [
      {
        sceneNumber: 1,
        narration: `A magical Studio Ghibli scene unfolds featuring ${cleanIdea.slice(0, 95)}.`,
        imagePrompt: `${cleanIdea}, ${motionSuffix}, ${framing}`,
        motionEffect: /rain|storm|water|ocean/i.test(cleanIdea)
          ? "rain"
          : /lantern|night|fire|moon|star/i.test(cleanIdea)
            ? "lanterns"
            : "leaves",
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
    const systemInstruction = buildSystemInstruction(aspectRatio, outputMode);
    const userPrompt = [
      `User request (preserve every detail faithfully): "${prompt}"`,
      `Output type: ${outputMode === "video" ? "1 Animated Studio Ghibli Video" : "1 High-Detail Studio Ghibli Illustration"}`,
      `Target aesthetic: Studio Ghibli Anime (${aspectRatio})`,
      "Return clean JSON matching the schema with title, characterBible, and 1 scene.",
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
      : buildLocalGhibliFallback(prompt, outputMode, aspectRatio);
    const modelUsed = result ? result.modelUsed : "ghibli-local-director";

    const characterSeed = createRandomSeed();
    const characterBible = finalStory.characterBible.trim();

    const scenes: SceneItem[] = finalStory.scenes
      .slice(0, 1)
      .map((scene) => {
        const fullPrompt = buildConsistentGhibliPrompt(
          characterBible,
          scene.imagePrompt
        );

        return {
          sceneNumber: 1,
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
    const fallback = buildLocalGhibliFallback("Studio Ghibli scenic meadow", "video", "16:9");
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
