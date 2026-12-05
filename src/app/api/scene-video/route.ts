import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import {
  fetchWithTimeout,
  getOrderedKeyPool,
  isEndpointCoolingDown,
  isKeyCoolingDown,
  markEndpointCooldown,
  markKeyCooldown,
} from "@/lib/keyPool";

export const maxDuration = 60;

const videoPostSchema = z.object({
  keyframeDataUrl: z.string().max(4_000_000).optional(),
  imageUrl: z.string().optional(),
  prompt: z.string().min(1).max(1200),
  seed: z.number().int().positive().optional(),
  aspectRatio: z.enum(["16:9", "9:16"]).default("16:9"),
});

async function tryHuggingFaceI2V(
  prompt: string,
  keyframeDataUrl?: string
): Promise<{ videoDataUrl: string; provider: string } | null> {
  const tokens = getOrderedKeyPool("hf", process.env.HF_TOKEN);
  if (tokens.length === 0 || !keyframeDataUrl) return null;

  for (const token of tokens) {
    // 1. Try Hugging Face Inference Provider (Wan2.1 I2V)
    if (!isKeyCoolingDown("hf_router_wan", token)) {
      try {
        const res = await fetchWithTimeout(
          "https://router.huggingface.co/wavespeed/api/v3/wavespeed-ai/wan-2.1/i2v-480p",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              prompt: `${prompt}, smooth anime character movement, hair and clothes blowing in wind`,
              image: keyframeDataUrl,
              duration: 5,
            }),
          },
          22_000
        );

        const ct = res.headers.get("content-type") ?? "";
        if (res.ok && ct.startsWith("video/")) {
          const buf = await res.arrayBuffer();
          if (buf.byteLength > 10_000) {
            return {
              videoDataUrl: `data:${ct};base64,${Buffer.from(buf).toString("base64")}`,
              provider: "hf-wan-i2v",
            };
          }
        } else if (res.status === 402 || res.status === 429) {
          markKeyCooldown("hf_router_wan", token, 600_000);
        }
      } catch {
        // fall through cleanly
      }
    }

    // 2. Try Wan 2.2 Lightning Space via Gradio Upload + I2V
    if (!isEndpointCoolingDown("hf_space_wan22")) {
      try {
        if (keyframeDataUrl.startsWith("data:image/")) {
          const commaIdx = keyframeDataUrl.indexOf(",");
          const meta = keyframeDataUrl.slice(5, commaIdx);
          const mime = meta.split(";")[0] || "image/jpeg";
          const ext = mime.includes("png")
            ? "png"
            : mime.includes("webp")
              ? "webp"
              : "jpg";
          const bytes = Buffer.from(
            keyframeDataUrl.slice(commaIdx + 1),
            "base64"
          );

          const form = new FormData();
          form.append(
            "files",
            new Blob([bytes], { type: mime }),
            `keyframe.${ext}`
          );

          const uploadRes = await fetchWithTimeout(
            "https://ast-1320-wan-2-2-14b-image-to-video-lightning.hf.space/gradio_api/upload",
            {
              method: "POST",
              headers: { Authorization: `Bearer ${token}` },
              body: form,
            },
            8_000
          );

          if (uploadRes.ok) {
            const uploadedPaths = (await uploadRes.json()) as string[];
            const uploadedPath = uploadedPaths?.[0];
            if (uploadedPath) {
              const subRes = await fetchWithTimeout(
                "https://ast-1320-wan-2-2-14b-image-to-video-lightning.hf.space/gradio_api/call/generate_video",
                {
                  method: "POST",
                  headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json",
                  },
                  body: JSON.stringify({
                    data: [
                      { path: uploadedPath, meta: { _type: "gradio.FileData" } },
                      null,
                      `${prompt}, characters moving smoothly, hair and clothes swaying in gentle breeze`,
                      6,
                      "blurry, distorted, static, ugly, watermark",
                      4.5,
                      1,
                      1,
                      0,
                      true,
                      6,
                      "UniPCMultistep",
                      3,
                      16,
                      true,
                      true,
                      true,
                      true,
                    ],
                  }),
                },
                8_000
              );

              if (subRes.ok) {
                const { event_id } = (await subRes.json()) as {
                  event_id?: string;
                };
                if (event_id) {
                  const sseRes = await fetchWithTimeout(
                    `https://ast-1320-wan-2-2-14b-image-to-video-lightning.hf.space/gradio_api/call/generate_video/${event_id}`,
                    { headers: { Authorization: `Bearer ${token}` } },
                    18_000
                  );
                  if (sseRes.ok) {
                    const sseText = await sseRes.text();
                    if (!/ZeroGPU quota exceeded|event:\s*error/i.test(sseText)) {
                      const vidMatch = sseText.match(
                        /https:\/\/[^\s"\\]+\.mp4/i
                      );
                      if (vidMatch) {
                        const vidRes = await fetchWithTimeout(
                          vidMatch[0],
                          { headers: { Authorization: `Bearer ${token}` } },
                          15_000
                        );
                        if (vidRes.ok) {
                          const buf = await vidRes.arrayBuffer();
                          return {
                            videoDataUrl: `data:video/mp4;base64,${Buffer.from(buf).toString("base64")}`,
                            provider: "hf-wan22-space",
                          };
                        }
                      }
                    } else {
                      markEndpointCooldown("hf_space_wan22", 180_000);
                    }
                  }
                }
              } else {
                markEndpointCooldown("hf_space_wan22", 120_000);
              }
            }
          } else {
            markEndpointCooldown("hf_space_wan22", 120_000);
          }
        }
      } catch {
        markEndpointCooldown("hf_space_wan22", 120_000);
      }
    }
  }

  return null;
}

async function tryPollinationsVideoPool(
  prompt: string,
  seed: number,
  aspectRatio: "16:9" | "9:16"
): Promise<{ videoDataUrl: string; provider: string } | null> {
  const keys = getOrderedKeyPool(
    "pollinations",
    process.env.POLLINATIONS_API_KEY
  );
  if (keys.length === 0) return null;

  for (const key of keys) {
    try {
      const url = `https://gen.pollinations.ai/video/${encodeURIComponent(
        prompt
      )}?model=wan-2.2-fast&duration=5&aspectRatio=${aspectRatio}&seed=${seed}`;
      const res = await fetchWithTimeout(
        url,
        { headers: { Authorization: `Bearer ${key}` } },
        25_000
      );
      const ct = res.headers.get("content-type") ?? "";
      if (res.ok && ct.startsWith("video/")) {
        const buf = await res.arrayBuffer();
        if (buf.byteLength > 10_000) {
          return {
            videoDataUrl: `data:${ct};base64,${Buffer.from(buf).toString("base64")}`,
            provider: "pollinations-video",
          };
        }
      } else if (res.status === 402 || res.status === 429) {
        markKeyCooldown("pollinations", key, 180_000);
      }
    } catch {
      markKeyCooldown("pollinations", key, 60_000);
    }
  }

  return null;
}

async function tryGeminiOmniVideoPool(
  prompt: string,
  aspectRatio: "16:9" | "9:16"
): Promise<{ interactionId: string; apiKeyIndex: number } | null> {
  const keys = getOrderedKeyPool("gemini_video", process.env.GEMINI_API_KEY);
  for (let i = 0; i < keys.length; i++) {
    const apiKey = keys[i];
    if (isKeyCoolingDown("gemini_video", apiKey)) continue;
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
            aspect_ratio: aspectRatio,
          },
        },
        {
          timeout_ms: 10_000,
          retries: { strategy: "none" },
        }
      );

      if (interaction.id) {
        return { interactionId: interaction.id, apiKeyIndex: i };
      }
    } catch {
      markKeyCooldown("gemini_video", apiKey, 300_000);
    }
  }
  return null;
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const parsed = videoPostSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ status: "fallback_motion" });
    }

    const { keyframeDataUrl, prompt, seed = 42, aspectRatio } = parsed.data;

    // 1. Hugging Face Image-to-Video (Wan2.1 / Wan2.2 Lightning) using locked keyframe
    const hfVid = await tryHuggingFaceI2V(prompt, keyframeDataUrl);
    if (hfVid) {
      return NextResponse.json({
        status: "done",
        provider: hfVid.provider,
        videoDataUrl: hfVid.videoDataUrl,
      });
    }

    // 2. Pollinations Video API (when POLLINATIONS_API_KEY is configured)
    const polVid = await tryPollinationsVideoPool(prompt, seed, aspectRatio);
    if (polVid) {
      return NextResponse.json({
        status: "done",
        provider: polVid.provider,
        videoDataUrl: polVid.videoDataUrl,
      });
    }

    // 3. Gemini Omni 1.2 Flash (when Paid Tier GEMINI_API_KEY is configured)
    const omni = await tryGeminiOmniVideoPool(prompt, aspectRatio);
    if (omni) {
      return NextResponse.json({
        status: "pending",
        provider: "gemini-omni",
        interactionId: omni.interactionId,
      });
    }

    // 4. Clean seamless fallback to multi-layer parallax & wind/leaf canvas motion
    return NextResponse.json({ status: "fallback_motion" });
  } catch {
    return NextResponse.json({ status: "fallback_motion" });
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const interactionId = searchParams.get("interactionId");

  try {
    const keys = getOrderedKeyPool("gemini_video", process.env.GEMINI_API_KEY);
    if (keys.length === 0 || !interactionId) {
      return NextResponse.json({ status: "fallback_motion" });
    }

    const ai = new GoogleGenAI({
      apiKey: keys[0],
      httpOptions: { apiVersion: "v1beta" },
    });
    const res = await ai.interactions.get(interactionId);

    if (res.status === "failed" || res.status === "cancelled") {
      markKeyCooldown("gemini_video", keys[0], 300_000);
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
