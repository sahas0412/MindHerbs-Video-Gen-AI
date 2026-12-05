import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import {
  ANIMATION_STYLES,
  STYLE_METADATA,
  type AnimationStyle,
  type GeneratedStoryResponse,
  type MotionEffect,
  type SceneItem,
} from "@/lib/types";
import {
  buildPollinationsImageUrl,
  createRandomSeed,
} from "@/lib/pollinations";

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
  style: z.enum(ANIMATION_STYLES).default("3D Pixar / Disney Animation"),
  outputMode: z.enum(["video", "images"]).default("video"),
});

const geminiOutputSchema = z.object({
  title: z.string().min(1),
  characterProfile: z.string().min(1),
  scenes: z
    .array(
      z.object({
        sceneNumber: z.number().int(),
        narration: z.string().min(1),
        imagePrompt: z.string().min(1),
        motionEffect: z.enum(MOTION_EFFECTS).default("sparkles"),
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
        "A concise 3-to-6 word English title for the animated story.",
    },
    characterProfile: {
      type: "string",
      description:
        "A concise 10-to-16 word immutable visual appearance description for the main character (species/age, key color, clothing/accessory).",
    },
    scenes: {
      type: "array",
      minItems: 4,
      maxItems: 4,
      description:
        "Exactly 4 sequential scenes forming a clear story arc: opening, discovery, climax, and finale.",
      items: {
        type: "object",
        properties: {
          sceneNumber: {
            type: "integer",
            description: "Scene number from 1 to 4.",
          },
          narration: {
            type: "string",
            description:
              "One clear, vivid English subtitle sentence (10 to 18 words) describing a concrete visible moment.",
          },
          imagePrompt: {
            type: "string",
            description:
              "A tight 25-to-40 word visual prompt depicting the EXACT character, action, objects, and setting described in narration, plus the requested style. Must directly match narration with zero abstract fluff and no text/watermarks.",
          },
          motionEffect: {
            type: "string",
            enum: ["sparkles", "lanterns", "rain", "leaves", "dust"],
            description:
              "Best atmospheric particle overlay matching the scene setting.",
          },
        },
        required: ["sceneNumber", "narration", "imagePrompt", "motionEffect"],
      },
    },
  },
  required: ["title", "characterProfile", "scenes"],
};

interface ModelCandidate {
  model: string;
  thinkingLevel?: "low" | "medium";
  timeoutMs: number;
}

const MODEL_FALLBACK_CHAIN: ModelCandidate[] = [
  { model: "gemini-4-hydrogen", thinkingLevel: "medium", timeoutMs: 8_500 },
  { model: "gemini-3.5-flash-lite", thinkingLevel: "medium", timeoutMs: 16_000 },
  { model: "gemini-3.1-flash-lite", timeoutMs: 16_000 },
];

const modelCooldownUntil = new Map<string, number>();

function getErrorStatus(err: unknown): number {
  if (
    typeof err === "object" &&
    err !== null &&
    "status" in err &&
    typeof (err as { status: unknown }).status === "number"
  ) {
    return (err as { status: number }).status;
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (/^\s*503\b|high demand|unavailable|overloaded/i.test(msg)) return 503;
  if (/^\s*429\b|rate limit|quota|resource exhausted/i.test(msg)) return 429;
  if (/^\s*401\b|^\s*403\b|api key|unauthenticated|permission/i.test(msg)) {
    return 401;
  }
  if (/timeout|aborted/i.test(msg)) return 504;
  return 500;
}

function isRetryableOrFallbackError(err: unknown): boolean {
  const status = getErrorStatus(err);
  return (
    status === 404 ||
    status === 429 ||
    status === 500 ||
    status === 503 ||
    status === 504
  );
}

function formatCrispImagePrompt(
  rawImagePrompt: string,
  style: AnimationStyle
): string {
  const styleMeta = STYLE_METADATA[style];
  const cleaned = rawImagePrompt
    .replace(/\b(no text|no watermark|8k|octane render|subsurface scattering)\b/gi, "")
    .replace(/\s+/g, " ")
    .replace(/,\s*,/g, ",")
    .trim();

  const hasStyle = cleaned
    .toLowerCase()
    .includes(styleMeta.shortLabel.toLowerCase());

  const combined = hasStyle ? cleaned : `${cleaned}, ${styleMeta.conciseTag}`;
  return combined.slice(0, 320);
}

async function generateStoryboardWithFallback(
  client: GoogleGenAI,
  systemInstruction: string,
  userPrompt: string
): Promise<{ rawText: string; modelUsed: string }> {
  const now = Date.now();
  const readyCandidates = MODEL_FALLBACK_CHAIN.filter(
    (c) => (modelCooldownUntil.get(c.model) ?? 0) <= now
  );
  const candidatesToTry =
    readyCandidates.length > 0 ? readyCandidates : MODEL_FALLBACK_CHAIN;

  let lastError: unknown = null;

  for (const candidate of candidatesToTry) {
    try {
      const interaction = await client.interactions.create(
        {
          model: candidate.model,
          system_instruction: systemInstruction,
          input: userPrompt,
          store: false,
          ...(candidate.thinkingLevel
            ? {
                generation_config: {
                  thinking_level: candidate.thinkingLevel,
                },
              }
            : {}),
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: storyboardJsonSchema,
          },
        },
        {
          timeout_ms: candidate.timeoutMs,
          retries: { strategy: "none" },
        }
      );

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        throw new Error(`Model ${candidate.model} returned an empty response.`);
      }

      modelCooldownUntil.delete(candidate.model);
      return { rawText, modelUsed: candidate.model };
    } catch (err) {
      lastError = err;
      const status = getErrorStatus(err);

      if (status === 401 || status === 403) {
        throw err;
      }
      if (!isRetryableOrFallbackError(err)) {
        throw err;
      }

      const cooldownMs = status === 429 ? 180_000 : 60_000;
      modelCooldownUntil.set(candidate.model, Date.now() + cooldownMs);
      console.warn(
        `[/api/generate] ${candidate.model} failed (${status}), trying next fallback model...`
      );
    }
  }

  try {
    await new Promise((resolve) => setTimeout(resolve, 600));
    const finalModel = "gemini-3.5-flash-lite";
    const interaction = await client.interactions.create(
      {
        model: finalModel,
        system_instruction: systemInstruction,
        input: userPrompt,
        store: false,
        generation_config: { thinking_level: "low" },
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: storyboardJsonSchema,
        },
      },
      {
        timeout_ms: 20_000,
        retries: { strategy: "none" },
      }
    );
    const rawText = interaction.output_text?.trim();
    if (rawText) {
      return { rawText, modelUsed: finalModel };
    }
  } catch (retryErr) {
    lastError = retryErr;
  }

  throw lastError ?? new Error("Unable to generate story right now.");
}

export async function POST(request: Request) {
  try {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return NextResponse.json(
        {
          error:
            "Missing GEMINI_API_KEY in .env.local. Please add your Gemini API key on the server and restart the app.",
        },
        { status: 500 }
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request body." },
        { status: 400 }
      );
    }

    const parsedRequest = requestSchema.safeParse(body);
    if (!parsedRequest.success) {
      const firstIssue =
        parsedRequest.error.issues[0]?.message ?? "Invalid story request.";
      return NextResponse.json({ error: firstIssue }, { status: 400 });
    }

    const { prompt, style, outputMode } = parsedRequest.data;
    const styleMeta = STYLE_METADATA[style];
    const client = new GoogleGenAI({ apiKey });

    const systemInstruction = [
      "You are a film director creating a 4-scene storyboard for MindHerbs AI Video Generator.",
      "STRICT VISUAL-TO-SUBTITLE GROUNDING RULES:",
      "1. Define a concise 10-to-16 word characterProfile with clear, unmistakable visual traits (e.g., 'a cheerful grey baby elephant wearing a red bow tie').",
      "2. Write 4 short, natural English narration subtitles (10-18 words each) describing concrete, visible actions.",
      "3. Each scene's imagePrompt MUST be 25-40 words MAX and MUST literally show the exact subject, physical action, props, and environment spoken in that scene's narration.",
      "4. Always include the characterProfile traits in every scene's imagePrompt so the character stays consistent across all 4 scenes.",
      `5. End every imagePrompt with "${styleMeta.conciseTag}".`,
      "6. Avoid long buzzword lists, abstract metaphors, or extra background characters that confuse image generators.",
    ].join("\n");

    const userPrompt = [
      `Story premise: "${prompt}"`,
      `Visual style: "${style}"`,
      "",
      "Generate a 4-scene storyboard JSON where every scene's imagePrompt directly illustrates its narration subtitle cleanly and accurately.",
    ].join("\n");

    const { rawText, modelUsed } = await generateStoryboardWithFallback(
      client,
      systemInstruction,
      userPrompt
    );

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      return NextResponse.json(
        { error: "Failed to parse structured story output from Gemini." },
        { status: 502 }
      );
    }

    const validated = geminiOutputSchema.safeParse(parsedJson);
    if (!validated.success) {
      return NextResponse.json(
        {
          error:
            "Generated story structure was incomplete. Please try generating again.",
        },
        { status: 502 }
      );
    }

    const scenes: SceneItem[] = validated.data.scenes
      .slice()
      .sort((a, b) => a.sceneNumber - b.sceneNumber)
      .map((scene, index) => {
        const sceneNumber = index + 1;
        const crispPrompt = formatCrispImagePrompt(scene.imagePrompt, style);
        const seed = createRandomSeed();

        return {
          sceneNumber,
          narration: scene.narration.trim(),
          imagePrompt: crispPrompt,
          motionEffect: scene.motionEffect as MotionEffect,
          seed,
          imageUrl: buildPollinationsImageUrl(crispPrompt, seed),
        };
      });

    const responsePayload: GeneratedStoryResponse = {
      title: validated.data.title.trim(),
      style,
      outputMode,
      characterProfile: validated.data.characterProfile.trim(),
      scenes,
      modelUsed,
    };

    return NextResponse.json(responsePayload, { status: 200 });
  } catch (err: unknown) {
    console.error("[/api/generate] Error:", err);

    const status = getErrorStatus(err);
    const rawMessage =
      err instanceof Error
        ? err.message
        : "Unexpected error generating animated story.";

    const friendlyMessage =
      status === 401 || status === 403
        ? "Gemini API authentication failed. Please verify your GEMINI_API_KEY in .env.local."
        : status === 429
          ? "Gemini API quota is temporarily busy. Please wait a few seconds and try again."
          : status === 503 || status === 504
            ? "AI story generation servers are experiencing temporary demand. Please try again in a moment."
            : rawMessage;

    return NextResponse.json(
      { error: friendlyMessage },
      { status: status >= 400 && status < 600 ? status : 500 }
    );
  }
}
