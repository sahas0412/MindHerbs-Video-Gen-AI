import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { GEMINI_VOICES } from "@/lib/types";

export const maxDuration = 60;

const ttsSchema = z.object({
  text: z.string().trim().min(1).max(600),
  voice: z.string().trim().optional(),
  style: z.string().trim().optional(),
});

const TTS_MODELS = ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"];
const VALID_VOICE_IDS = new Set(GEMINI_VOICES.map((v) => v.id));

let ttsCooldownUntil = 0;

export async function POST(request: Request) {
  try {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return NextResponse.json({ status: "unavailable" }, { status: 200 });
    }

    if (Date.now() < ttsCooldownUntil) {
      return NextResponse.json({ status: "unavailable" }, { status: 200 });
    }

    const body = await request.json().catch(() => null);
    const parsed = ttsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid TTS request." },
        { status: 400 }
      );
    }

    const voice =
      parsed.data.voice && VALID_VOICE_IDS.has(parsed.data.voice)
        ? parsed.data.voice
        : "Aoede";
    const narrationStyle =
      parsed.data.style || "warm, natural, expressive cinematic storyteller";

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { apiVersion: "v1beta" },
    });

    for (const model of TTS_MODELS) {
      try {
        const interaction = await ai.interactions.create(
          {
            model,
            input: [
              {
                type: "user_input",
                content: [
                  {
                    type: "text",
                    text: parsed.data.text,
                    annotations: [
                      {
                        type: "speech_metadata",
                        style: narrationStyle,
                      },
                    ],
                  },
                ],
              },
            ],
            response_format: { type: "audio" },
            generation_config: {
              speech_config: [{ voice }],
            },
            store: false,
          },
          {
            timeout_ms: 18_000,
            retries: { strategy: "none" },
          }
        );

        const audio = interaction.output_audio;
        if (audio?.data) {
          const mime = audio.mime_type || "audio/wav";
          return NextResponse.json({
            status: "ok",
            modelUsed: model,
            voice,
            audioDataUrl: `data:${mime};base64,${audio.data}`,
          });
        }
      } catch (err: unknown) {
        const status =
          typeof err === "object" &&
          err !== null &&
          "status" in err &&
          typeof (err as { status: unknown }).status === "number"
            ? (err as { status: number }).status
            : 500;
        if (status === 429) {
          ttsCooldownUntil = Date.now() + 45_000;
        }
        console.warn(`[/api/tts] ${model} failed (${status}), trying next...`);
      }
    }

    return NextResponse.json({ status: "unavailable" }, { status: 200 });
  } catch (err) {
    console.error("[/api/tts] Error:", err);
    return NextResponse.json({ status: "unavailable" }, { status: 200 });
  }
}
