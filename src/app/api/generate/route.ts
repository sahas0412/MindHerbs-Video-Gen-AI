import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import {
  IMAGE_STYLES,
  type AspectRatio,
  type GeneratedImagePlan,
  type ImageStyle,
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

const requestSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(3, "Please describe the image you want to create (at least 3 characters).")
    .max(1000, "Prompt is too long. Please keep it under 1000 characters."),
  style: z.enum(["realistic", "ghibli", "illustration"]).default("realistic"),
  aspectRatio: z.enum(["16:9", "9:16"]).default("16:9"),
});

const llmOutputSchema = z.object({
  title: z.string().min(1),
  subjectAnchor: z.string().min(1),
  imagePrompt: z.string().min(1),
});

const imagePlanJsonSchema = {
  type: "object",
  properties: {
    title: {
      type: "string",
      description: "A crisp 3-to-6 word English title reflecting the image.",
    },
    subjectAnchor: {
      type: "string",
      description:
        "Exact visual anchor (10-22 words) locking every subject, outfit, color, age, and prop from the user request.",
    },
    imagePrompt: {
      type: "string",
      description:
        "Clear 32-to-58 word visual scene description preserving 100% of every entity, pose, count, setting, lighting, and camera framing requested by the user.",
    },
  },
  required: ["title", "subjectAnchor", "imagePrompt"],
};

const GEMINI_STORY_MODELS = [
  "gemini-4-hydrogen",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
];

function buildConsistentStyledPrompt(
  subjectAnchor: string,
  craftedPrompt: string,
  style: ImageStyle
): string {
  const cleanAnchor = subjectAnchor.replace(/\s+/g, " ").trim();
  let cleanBody = craftedPrompt.replace(/\s+/g, " ").trim();

  if (
    cleanAnchor &&
    cleanBody.toLowerCase().startsWith(cleanAnchor.slice(0, 20).toLowerCase())
  ) {
    cleanBody = cleanBody.slice(cleanAnchor.length).replace(/^[,.\s]+/, "");
  }

  const suffix = IMAGE_STYLES[style].promptSuffix;
  const combined = cleanAnchor
    ? `${cleanAnchor}, ${cleanBody}, ${suffix}`
    : `${cleanBody}, ${suffix}`;

  return combined.slice(0, 780);
}

function buildSystemInstruction(
  style: ImageStyle,
  aspectRatio: AspectRatio
): string {
  const framing =
    aspectRatio === "9:16"
      ? "vertical 9:16 portrait composition"
      : "wide 16:9 widescreen composition";

  const styleDirection =
    style === "realistic"
      ? [
          "STYLE TARGET: Ultra-Detailed DSLR Photography (Nano Banana Pro fidelity).",
          "- Specify natural camera glass (e.g. 50mm or 85mm f/1.8 lens), rich micro-textures (authentic skin pores, hair strands, fabric weaves, brushed metal/water reflections), realistic bounce lighting, and natural symmetrical anatomy with clean hands/fingers.",
          "- AVOID anime terms, CGI/3D buzzwords, or spam words ('8k masterpiece hyperrealistic') that cause plastic textures.",
        ].join("\n")
      : style === "ghibli"
        ? [
            "STYLE TARGET: Theatrical Studio Ghibli Anime Cinema Still.",
            "- Specify crisp fine sepia ink line art, expressive natural eyes, accurate anatomy & clean hands, rich gouache foliage textures, billowing painted clouds, and warm sunlit depth.",
            "- AVOID photorealism or 3D CGI terms.",
          ].join("\n")
        : [
            "STYLE TARGET: High-Craft Collector Artbook Digital Illustration.",
            "- Specify crisp silhouette readability, rich layered material textures, cohesive cinema palette, glowing volumetric rim light, and accurate clean anatomy.",
          ].join("\n");

  return [
    "You are an elite visual prompt architect for MindHerbs AI Image Generator.",
    styleDirection,
    "STRICT ACCURACY & MICRO-DETAIL RULES:",
    "1. Keep 100% of every subject, clothing, color, count, pose, emotion, prop, and location in the user's request. NEVER swap or invent unrelated characters or objects.",
    `2. Write 38-to-65 concrete descriptive words composing subjects clearly for ${framing} with crisp foreground-to-background depth and micro-detail.`,
    "3. Output strict JSON matching { title, subjectAnchor, imagePrompt }.",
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

async function tryGeminiPlanPool(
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
              schema: imagePlanJsonSchema,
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

async function tryOpenAiCompatiblePlanPool(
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
        headers["HTTP-Referer"] = "https://mindherbs-ai-image.vercel.app";
        headers["X-Title"] = "MindHerbs AI Image Generator";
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
                content: `${userPrompt}\n\nRespond ONLY with valid JSON containing title, subjectAnchor, and imagePrompt.`,
              },
            ],
            temperature: 0.55,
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

function buildLocalStyledFallback(
  userIdea: string,
  style: ImageStyle,
  aspectRatio: AspectRatio
): z.infer<typeof llmOutputSchema> {
  const cleanIdea = userIdea.replace(/\s+/g, " ").trim();
  const framing =
    aspectRatio === "9:16"
      ? "vertical 9:16 portrait composition"
      : "wide 16:9 scenic framing";

  const titleWords = cleanIdea
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .slice(0, 5)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");

  const styleHint =
    style === "realistic"
      ? "balanced natural lighting, crisp 50mm photography clarity"
      : style === "ghibli"
        ? "warm sunlit bounce light, lush hand-painted anime scenery"
        : "rich harmonious colors, crisp editorial illustration detail";

  return {
    title: titleWords || `MindHerbs ${IMAGE_STYLES[style].label}`,
    subjectAnchor: cleanIdea.slice(0, 150),
    imagePrompt: `${cleanIdea}, ${styleHint}, ${framing}`,
  };
}

export async function POST(request: Request) {
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Please provide a valid image prompt." },
        { status: 400 }
      );
    }

    const parsedRequest = requestSchema.safeParse(body);
    if (!parsedRequest.success) {
      const firstIssue =
        parsedRequest.error.issues[0]?.message ??
        "Please describe the image you want to create.";
      return NextResponse.json({ error: firstIssue }, { status: 400 });
    }

    const { prompt, style, aspectRatio } = parsedRequest.data;
    const systemInstruction = buildSystemInstruction(style, aspectRatio);
    const userPrompt = [
      `User image description (preserve every detail faithfully): "${prompt}"`,
      `Selected art style: ${IMAGE_STYLES[style].label}`,
      `Aspect ratio: ${aspectRatio}`,
      "Return clean JSON matching { title, subjectAnchor, imagePrompt }.",
    ].join("\n");

    let result = await tryGeminiPlanPool(systemInstruction, userPrompt);

    if (!result) {
      result = await tryOpenAiCompatiblePlanPool(
        "groq",
        "https://api.groq.com/openai/v1/chat/completions",
        "llama-3.3-70b-versatile",
        process.env.GROQ_API_KEY,
        systemInstruction,
        userPrompt
      );
    }

    if (!result) {
      result = await tryOpenAiCompatiblePlanPool(
        "openrouter",
        "https://openrouter.ai/api/v1/chat/completions",
        "meta-llama/llama-3.3-70b-instruct:free",
        process.env.OPENROUTER_API_KEY,
        systemInstruction,
        userPrompt
      );
    }

    const finalPlan = result
      ? result.data
      : buildLocalStyledFallback(prompt, style, aspectRatio);
    const modelUsed = result ? result.modelUsed : `local-${style}-architect`;

    const seed = createRandomSeed();
    const subjectAnchor = finalPlan.subjectAnchor.trim();
    const imagePrompt = buildConsistentStyledPrompt(
      subjectAnchor,
      finalPlan.imagePrompt,
      style
    );

    const responsePayload: GeneratedImagePlan = {
      title: finalPlan.title.trim(),
      style,
      aspectRatio,
      subjectAnchor,
      imagePrompt,
      seed,
      fallbackUrl: buildPollinationsImageUrl(imagePrompt, seed, aspectRatio),
      modelUsed,
    };

    return NextResponse.json(responsePayload, { status: 200 });
  } catch (err) {
    console.warn("[/api/generate] Falling back to local template:", err);

    const seed = createRandomSeed();
    const fallback = buildLocalStyledFallback(
      "Sunlit coastal hills overlooking peaceful sea",
      "realistic",
      "16:9"
    );
    const imagePrompt = buildConsistentStyledPrompt(
      fallback.subjectAnchor,
      fallback.imagePrompt,
      "realistic"
    );

    return NextResponse.json(
      {
        title: fallback.title,
        style: "realistic",
        aspectRatio: "16:9",
        subjectAnchor: fallback.subjectAnchor,
        imagePrompt,
        seed,
        fallbackUrl: buildPollinationsImageUrl(imagePrompt, seed, "16:9"),
        modelUsed: "local-realistic-architect",
      } satisfies GeneratedImagePlan,
      { status: 200 }
    );
  }
}
