import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { GEMINI_VOICES } from "@/lib/types";
import {
  getOrderedKeyPool,
  isKeyCoolingDown,
  markKeyCooldown,
} from "@/lib/keyPool";

export const maxDuration = 60;

const ttsSchema = z.object({
  text: z.string().trim().min(1).max(600),
  voice: z.string().trim().optional(),
  style: z.string().trim().optional(),
});

const TTS_MODELS = ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"];
const VALID_VOICE_IDS = new Set(GEMINI_VOICES.map((v) => v.id));

export async function POST(request: Request) {
  try {
    const keys = getOrderedKeyPool("gemini_tts", process.env.GEMINI_API_KEY);
    if (keys.length === 0) {
      return NextResponse.json(
        { status: "fallback", fallbackToBrowserTTS: true },
        { status: 200 }
      );
    }

    const body = await request.json().catch(() => null);
    const parsed = ttsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { status: "fallback", fallbackToBrowserTTS: true },
        { status: 200 }
      );
    }

    const voice =
      parsed.data.voice && VALID_VOICE_IDS.has(parsed.data.voice)
        ? parsed.data.voice
        : "Aoede";
    const narrationStyle =
      parsed.data.style || "warm, natural, expressive cinematic storyteller";

    for (const apiKey of keys) {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { apiVersion: "v1beta" },
      });

      for (const model of TTS_MODELS) {
        const cooldownBucket = `gemini_tts_${model}`;
        if (isKeyCoolingDown(cooldownBucket, apiKey)) {
          continue;
        }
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
              timeout_ms: 12_000,
              retries: { strategy: "none" },
            }
          );

          const audio = interaction.output_audio;
          if (audio?.data) {
            const mime = audio.mime_type || "audio/wav";
            return NextResponse.json({
              status: "ok",
              fallbackToBrowserTTS: false,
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
            markKeyCooldown(cooldownBucket, apiKey, 300_000);
            continue;
          }
          if (status === 401 || status === 403) {
            markKeyCooldown("gemini_tts", apiKey, 300_000);
            break;
          }
        }
      }
    }

    return NextResponse.json(
      { status: "fallback", fallbackToBrowserTTS: true },
      { status: 200 }
    );
  } catch {
    return NextResponse.json(
      { status: "fallback", fallbackToBrowserTTS: true },
      { status: 200 }
    );
  }
}
