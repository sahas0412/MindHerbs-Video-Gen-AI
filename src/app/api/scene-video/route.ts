import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";

export const maxDuration = 60;

const videoPostSchema = z.object({
  prompt: z.string().min(1).max(1000),
  seed: z.number().int().positive().optional(),
});

let omniVideoCooldownUntil = 0;

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const parsed = videoPostSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid video generation request." },
        { status: 400 }
      );
    }

    const { prompt, seed } = parsed.data;

    // 1. Pollinations native video generation if POLLINATIONS_API_KEY is configured
    const pollinationsKey = process.env.POLLINATIONS_API_KEY?.trim();
    if (pollinationsKey) {
      try {
        const url = `https://gen.pollinations.ai/video/${encodeURIComponent(
          prompt
        )}?model=wan-2.2-fast&duration=5&aspectRatio=16:9&seed=${seed ?? 42}`;
        const res = await fetch(url, {
          headers: { Authorization: `Bearer ${pollinationsKey}` },
          signal: AbortSignal.timeout(45_000),
        });
        const ct = res.headers.get("content-type") ?? "";
        if (res.ok && ct.startsWith("video/")) {
          const buf = await res.arrayBuffer();
          return NextResponse.json({
            status: "done",
            provider: "pollinations-video",
            videoDataUrl: `data:${ct};base64,${Buffer.from(buf).toString("base64")}`,
          });
        }
      } catch {
        // fall through to Gemini Omni check
      }
    }

    // 2. Gemini Omni 1.2 Flash generative video if Paid Tier GEMINI_API_KEY is available
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (apiKey && Date.now() > omniVideoCooldownUntil) {
      try {
        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: { apiVersion: "v1beta" },
        });
        const interaction = await ai.interactions.create(
          {
            model: "gemini-omni-1.2-flash",
            input: prompt,
            background: true,
            response_format: {
              type: "video",
              duration: "4s",
              aspect_ratio: "16:9",
            },
          },
          {
            timeout_ms: 10_000,
            retries: { strategy: "none" },
          }
        );

        if (interaction.id) {
          return NextResponse.json({
            status: "pending",
            provider: "gemini-omni",
            interactionId: interaction.id,
          });
        }
      } catch {
        omniVideoCooldownUntil = Date.now() + 300_000;
      }
    }

    // Free Tier cleanly transitions to our 2.5D animated motion clip engine
    return NextResponse.json({ status: "fallback_motion" });
  } catch {
    return NextResponse.json({ status: "fallback_motion" });
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const interactionId = searchParams.get("interactionId");

  try {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey || !interactionId) {
      return NextResponse.json({ status: "fallback_motion" });
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { apiVersion: "v1beta" },
    });
    const res = await ai.interactions.get(interactionId);

    if (res.status === "failed" || res.status === "cancelled") {
      omniVideoCooldownUntil = Date.now() + 300_000;
      return NextResponse.json({ status: "fallback_motion" });
    }

    if (res.status === "completed") {
      const video = res.output_video;
      if (video?.data) {
        const mime = video.mime_type || "video/mp4";
        return NextResponse.json({
          status: "done",
          provider: "gemini-omni",
          videoDataUrl: `data:${mime};base64,${video.data}`,
        });
      }
      return NextResponse.json({ status: "fallback_motion" });
    }

    return NextResponse.json({ status: "pending" });
  } catch {
    return NextResponse.json({ status: "fallback_motion" });
  }
}
