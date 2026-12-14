import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { getAspectDimensions, type AspectRatio } from "@/lib/types";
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

interface HfJobDescriptor {
  spaceIdx: number;
  tokenIdx: number;
  spaceUrl: string;
  spaceName: string;
  endpoint: string;
  eventId: string;
  prompt: string;
  seed: number;
  aspectRatio: AspectRatio;
}

const HF_VIDEO_NEGATIVE =
  "worst quality, inconsistent motion, blurry, jittery, distorted, watermark, deformed limbs, static image";

const HF_VIDEO_SPACES: Array<{
  name: string;
  url: string;
  t2vEndpoint: string;
  buildT2VPayload: (
    prompt: string,
    seed: number,
    aspectRatio: AspectRatio
  ) => unknown[];
}> = [
  {
    name: "hf-ltx-2-turbo",
    url: "https://alexnasa-ltx-2-turbo.hf.space",
    t2vEndpoint: "generate_video",
    buildT2VPayload: (prompt, seed, aspectRatio) => {
      const { ltxWidth, ltxHeight } = getAspectDimensions(aspectRatio);
      return [
        null,
        null,
        prompt,
        null,
        "Text-to-Video",
        false,
        seed,
        false,
        ltxHeight,
        ltxWidth,
        "No LoRA",
        null,
      ];
    },
  },
  {
    name: "hf-ltx-2-3",
    url: "https://lightricks-ltx-2-3.hf.space",
    t2vEndpoint: "generate_video",
    buildT2VPayload: (prompt, seed, aspectRatio) => {
      const { ltxWidth, ltxHeight } = getAspectDimensions(aspectRatio);
      return [null, prompt, 3, false, seed, false, ltxHeight, ltxWidth];
    },
  },
  {
    name: "hf-ltx-distilled",
    url: "https://lightricks-ltx-video-distilled.hf.space",
    t2vEndpoint: "text_to_video",
    buildT2VPayload: (prompt, seed, aspectRatio) => {
      const { ltxWidth, ltxHeight } = getAspectDimensions(aspectRatio);
      return [
        prompt,
        HF_VIDEO_NEGATIVE,
        null,
        null,
        ltxHeight,
        ltxWidth,
        "text-to-video",
        3,
        9,
        seed,
        false,
        1,
        true,
      ];
    },
  },
];

function buildMotionPrompt(rawPrompt: string): string {
  const clean = rawPrompt.replace(/\s+/g, " ").trim();
  if (/flowing|running|walking|pedaling|flying|breeze|cinematic motion/i.test(clean)) {
    return `${clean}, fluid Studio Ghibli cel animation, lively character motion, gentle wind sweeping hair and clothes, smooth camera movement`.slice(
      0,
      580
    );
  }
  return `${clean}, lively Studio Ghibli anime animation, characters moving smoothly, hair and clothes billowing in gentle wind, foliage swaying, flowing water and drifting clouds, fluid dynamic camera movement`.slice(
    0,
    580
  );
}

function isAllowedVideoProxyUrl(urlString: string): boolean {
  try {
    const parsed = new URL(urlString);
    return (
      parsed.protocol === "https:" && parsed.hostname.endsWith(".hf.space")
    );
  } catch {
    return false;
  }
}

async function tryFalVideoPool(
  prompt: string,
  keyframeDataUrl?: string,
  aspectRatio: AspectRatio = "16:9"
): Promise<{ videoDataUrl: string; provider: string } | null> {
  const keys = getOrderedKeyPool("fal", process.env.FAL_KEY);
  if (keys.length === 0) return null;

  const useI2V = Boolean(keyframeDataUrl?.startsWith("data:image/"));
  const endpoint = useI2V
    ? "https://fal.run/fal-ai/ltx-video/image-to-video"
    : "https://fal.run/fal-ai/ltx-video";

  for (const key of keys) {
    try {
      const body: Record<string, unknown> = {
        prompt,
        aspect_ratio: aspectRatio,
      };
      if (useI2V && keyframeDataUrl) {
        body.image_url = keyframeDataUrl;
      }

      const res = await fetchWithTimeout(
        endpoint,
        {
          method: "POST",
          headers: {
            Authorization: `Key ${key}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        },
        45_000
      );

      if (!res.ok) {
        if (res.status === 401 || res.status === 402 || res.status === 429) {
          markKeyCooldown("fal_vid", key, 300_000);
        }
        continue;
      }

      const data = (await res.json()) as {
        video?: { url?: string };
      };
      const videoUrl = data.video?.url;
      if (!videoUrl) continue;

      const vidRes = await fetchWithTimeout(videoUrl, {}, 20_000);
      if (!vidRes.ok) continue;
      const buf = await vidRes.arrayBuffer();
      if (buf.byteLength > 10_000) {
        return {
          videoDataUrl: `data:video/mp4;base64,${Buffer.from(buf).toString("base64")}`,
          provider: "fal-ltx-video",
        };
      }
    } catch {
      markKeyCooldown("fal_vid", key, 60_000);
    }
  }

  return null;
}

async function trySiliconFlowVideoSubmit(
  prompt: string,
  aspectRatio: AspectRatio,
  keyframeDataUrl?: string
): Promise<{ siliconRequestId: string; apiKeyIdx: number } | null> {
  const keys = getOrderedKeyPool("siliconflow", process.env.SILICONFLOW_API_KEY);
  if (keys.length === 0) return null;

  const useI2V = Boolean(keyframeDataUrl?.startsWith("data:image/"));
  const imageSize = aspectRatio === "9:16" ? "720x1280" : "1280x720";

  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (isKeyCoolingDown("siliconflow_vid", key)) continue;
    try {
      const payload: Record<string, unknown> = {
        model: useI2V
          ? "Wan-AI/Wan2.1-I2V-14B-720P-Turbo"
          : "Wan-AI/Wan2.1-T2V-14B-Turbo",
        prompt,
        image_size: imageSize,
      };
      if (useI2V && keyframeDataUrl) {
        payload.image = keyframeDataUrl;
      }

      const res = await fetchWithTimeout(
        "https://api.siliconflow.com/v1/video/submit",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        },
        12_000
      );

      if (!res.ok) {
        if (res.status === 401 || res.status === 402 || res.status === 429) {
          markKeyCooldown("siliconflow_vid", key, 300_000);
        }
        continue;
      }

      const data = (await res.json()) as { requestId?: string };
      if (data.requestId) {
        return { siliconRequestId: data.requestId, apiKeyIdx: i };
      }
    } catch {
      markKeyCooldown("siliconflow_vid", key, 60_000);
    }
  }

  return null;
}

async function tryPollinationsVideoPool(
  prompt: string,
  seed: number,
  aspectRatio: AspectRatio
): Promise<{ videoDataUrl: string; provider: string } | null> {
  const keys = getOrderedKeyPool(
    "pollinations",
    process.env.POLLINATIONS_API_KEY
  );
  if (keys.length === 0) return null;

  for (const key of keys) {
    for (const modelName of ["wan-2.2-fast", "ltx-2.5-fast"]) {
      try {
        const url = `https://gen.pollinations.ai/video/${encodeURIComponent(
          prompt
        )}?model=${modelName}&duration=5&aspectRatio=${aspectRatio}&seed=${seed}`;
        const res = await fetchWithTimeout(
          url,
          { headers: { Authorization: `Bearer ${key}` } },
          38_000
        );
        const ct = res.headers.get("content-type") ?? "";
        if (res.ok && ct.startsWith("video/")) {
          const buf = await res.arrayBuffer();
          if (buf.byteLength > 10_000) {
            return {
              videoDataUrl: `data:${ct};base64,${Buffer.from(buf).toString("base64")}`,
              provider: `pollinations-${modelName}`,
            };
          }
        } else if (res.status === 402 || res.status === 429) {
          markKeyCooldown("pollinations", key, 180_000);
          break;
        }
      } catch {
        markKeyCooldown("pollinations", key, 60_000);
      }
    }
  }

  return null;
}

async function uploadKeyframeToSpace(
  baseUrl: string,
  keyframeDataUrl: string,
  token: string
): Promise<{ path: string; url: string; meta: { _type: string } } | null> {
  try {
    const commaIdx = keyframeDataUrl.indexOf(",");
    if (commaIdx === -1) return null;
    const meta = keyframeDataUrl.slice(5, commaIdx);
    const mime = meta.split(";")[0] || "image/png";
    const ext = mime.includes("png")
      ? "png"
      : mime.includes("webp")
        ? "webp"
        : "jpg";
    const bytes = Buffer.from(keyframeDataUrl.slice(commaIdx + 1), "base64");

    const form = new FormData();
    form.append("files", new Blob([bytes], { type: mime }), `frame.${ext}`);

    const uploadRes = await fetchWithTimeout(
      `${baseUrl}/gradio_api/upload`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      },
      9_000
    );
    if (!uploadRes.ok) return null;

    const uploaded = (await uploadRes.json()) as string[];
    const p = uploaded?.[0];
    if (!p) return null;
    return {
      path: p,
      url: `${baseUrl}/gradio_api/file=${p}`,
      meta: { _type: "gradio.FileData" },
    };
  } catch {
    return null;
  }
}

async function submitHfVideoSpaceJob(
  prompt: string,
  seed: number,
  aspectRatio: AspectRatio,
  startSpaceIdx = 0,
  startTokenIdx = 0,
  keyframeDataUrl?: string
): Promise<HfJobDescriptor | null> {
  const tokens = getOrderedKeyPool("hf", process.env.HF_TOKEN);
  if (tokens.length === 0) return null;

  for (let tIdx = startTokenIdx; tIdx < tokens.length; tIdx++) {
    const token = tokens[tIdx];
    if (isKeyCoolingDown("hf_zerogpu_vid", token)) continue;

    for (let sIdx = startSpaceIdx; sIdx < HF_VIDEO_SPACES.length; sIdx++) {
      const space = HF_VIDEO_SPACES[sIdx];
      if (isEndpointCoolingDown(`hf_vid:${space.name}`)) continue;

      try {
        let payload = space.buildT2VPayload(prompt, seed, aspectRatio);
        let endpoint = space.t2vEndpoint;

        // If caller explicitly supplied a crisp raster keyframe & LTX-2-TURBO supports I2V, optionally animate it cleanly
        if (
          keyframeDataUrl?.startsWith("data:image/") &&
          !keyframeDataUrl.startsWith("data:image/svg") &&
          space.name === "hf-ltx-2-turbo"
        ) {
          const fileRef = await uploadKeyframeToSpace(
            space.url,
            keyframeDataUrl,
            token
          );
          if (fileRef) {
            const { ltxWidth, ltxHeight } = getAspectDimensions(aspectRatio);
            payload = [
              fileRef,
              null,
              prompt,
              null,
              "Image-to-Video",
              false,
              seed,
              false,
              ltxHeight,
              ltxWidth,
              "No LoRA",
              null,
            ];
            endpoint = "generate_video";
          }
        }

        const subRes = await fetchWithTimeout(
          `${space.url}/gradio_api/call/${endpoint}`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ data: payload }),
          },
          9_000
        );

        if (!subRes.ok) {
          markEndpointCooldown(`hf_vid:${space.name}`, 120_000);
          continue;
        }

        const { event_id } = (await subRes.json()) as { event_id?: string };
        if (event_id) {
          return {
            spaceIdx: sIdx,
            tokenIdx: tIdx,
            spaceUrl: space.url,
            spaceName: space.name,
            endpoint,
            eventId: event_id,
            prompt,
            seed,
            aspectRatio,
          };
        }
      } catch {
        markEndpointCooldown(`hf_vid:${space.name}`, 90_000);
      }
    }
    startSpaceIdx = 0;
  }

  return null;
}

async function tryGeminiOmniVideoPool(
  prompt: string,
  aspectRatio: AspectRatio
): Promise<{ interactionId: string } | null> {
  const keys = getOrderedKeyPool("gemini_video", process.env.GEMINI_API_KEY);
  for (const apiKey of keys) {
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
        return { interactionId: interaction.id };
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
    const motionPrompt = buildMotionPrompt(prompt);

    // 1. Fal.ai LTX Video (if FAL_KEY is configured)
    const falVid = await tryFalVideoPool(
      motionPrompt,
      keyframeDataUrl,
      aspectRatio
    );
    if (falVid) {
      return NextResponse.json({
        status: "done",
        provider: falVid.provider,
        videoDataUrl: falVid.videoDataUrl,
      });
    }

    // 2. SiliconFlow Wan2.1 Video (if SILICONFLOW_API_KEY is configured)
    const sfSub = await trySiliconFlowVideoSubmit(
      motionPrompt,
      aspectRatio,
      keyframeDataUrl
    );
    if (sfSub) {
      return NextResponse.json({
        status: "pending",
        provider: "siliconflow-wan",
        siliconRequestId: sfSub.siliconRequestId,
      });
    }

    // 3. Pollinations Video API (if POLLINATIONS_API_KEY is configured)
    const polVid = await tryPollinationsVideoPool(
      motionPrompt,
      seed,
      aspectRatio
    );
    if (polVid) {
      return NextResponse.json({
        status: "done",
        provider: polVid.provider,
        videoDataUrl: polVid.videoDataUrl,
      });
    }

    // 4. Free Hugging Face LTX-2-TURBO / LTX-2-3 / LTX-Video-Distilled async Gradio Spaces
    const hfJob = await submitHfVideoSpaceJob(
      motionPrompt,
      seed,
      aspectRatio,
      0,
      0,
      keyframeDataUrl
    );
    if (hfJob) {
      return NextResponse.json({
        status: "pending",
        provider: hfJob.spaceName,
        hfJob,
      });
    }

    // 5. Gemini Omni 1.2 Flash (Paid Tier GEMINI_API_KEY)
    const omni = await tryGeminiOmniVideoPool(motionPrompt, aspectRatio);
    if (omni) {
      return NextResponse.json({
        status: "pending",
        provider: "gemini-omni",
        interactionId: omni.interactionId,
      });
    }

    return NextResponse.json({ status: "fallback_motion" });
  } catch {
    return NextResponse.json({ status: "fallback_motion" });
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const videoProxy = searchParams.get("videoProxy");
  const hfJobRaw = searchParams.get("hfJob");
  const siliconRequestId = searchParams.get("siliconRequestId");
  const interactionId = searchParams.get("interactionId");

  try {
    // A. Stream generated .mp4 cleanly from HF Space (prevents Vercel 4.5MB JSON limit & CORS issues)
    if (videoProxy) {
      if (!isAllowedVideoProxyUrl(videoProxy)) {
        return NextResponse.json(
          { error: "Video host is not allowed." },
          { status: 403 }
        );
      }

      const tokens = getOrderedKeyPool("hf", process.env.HF_TOKEN);
      const upstream = await fetchWithTimeout(
        videoProxy,
        {
          headers: tokens[0] ? { Authorization: `Bearer ${tokens[0]}` } : {},
        },
        30_000
      );
      if (!upstream.ok) {
        return NextResponse.json(
          { error: `Video stream returned ${upstream.status}` },
          { status: upstream.status }
        );
      }

      const ct = upstream.headers.get("content-type") ?? "video/mp4";
      const buf = await upstream.arrayBuffer();
      return new NextResponse(buf, {
        status: 200,
        headers: {
          "Content-Type": ct,
          "Cache-Control": "public, max-age=3600",
        },
      });
    }

    // B. Await Hugging Face Gradio Space SSE result cleanly (up to 48s inside maxDuration=60)
    if (hfJobRaw) {
      const hfJob = JSON.parse(hfJobRaw) as HfJobDescriptor;
      const tokens = getOrderedKeyPool("hf", process.env.HF_TOKEN);
      const token = tokens[hfJob.tokenIdx] ?? tokens[0];

      const sseRes = await fetchWithTimeout(
        `${hfJob.spaceUrl}/gradio_api/call/${hfJob.endpoint}/${encodeURIComponent(hfJob.eventId)}`,
        {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        },
        48_000
      );

      if (sseRes.ok) {
        const sseText = await sseRes.text();

        if (/ZeroGPU quota exceeded/i.test(sseText)) {
          if (token) markKeyCooldown("hf_zerogpu_vid", token, 900_000);
          const nextJob = await submitHfVideoSpaceJob(
            hfJob.prompt,
            hfJob.seed,
            hfJob.aspectRatio,
            0,
            hfJob.tokenIdx + 1
          );
          if (nextJob) {
            return NextResponse.json({
              status: "pending",
              provider: nextJob.spaceName,
              hfJob: nextJob,
            });
          }
          return NextResponse.json({ status: "fallback_motion" });
        }

        if (/event:\s*error/i.test(sseText)) {
          markEndpointCooldown(`hf_vid:${hfJob.spaceName}`, 120_000);
          const nextJob = await submitHfVideoSpaceJob(
            hfJob.prompt,
            hfJob.seed,
            hfJob.aspectRatio,
            hfJob.spaceIdx + 1,
            hfJob.tokenIdx
          );
          if (nextJob) {
            return NextResponse.json({
              status: "pending",
              provider: nextJob.spaceName,
              hfJob: nextJob,
            });
          }
          return NextResponse.json({ status: "fallback_motion" });
        }

        const vidMatch = sseText.match(/https:\/\/[^\s"\\]+\.mp4/i);
        if (vidMatch) {
          return NextResponse.json({
            status: "done",
            provider: hfJob.spaceName,
            videoUrl: `/api/scene-video?videoProxy=${encodeURIComponent(vidMatch[0])}`,
          });
        }
      }

      return NextResponse.json({ status: "fallback_motion" });
    }

    // C. Poll SiliconFlow Wan2.1 Video job
    if (siliconRequestId) {
      const keys = getOrderedKeyPool(
        "siliconflow",
        process.env.SILICONFLOW_API_KEY
      );
      if (keys.length === 0) {
        return NextResponse.json({ status: "fallback_motion" });
      }
      const res = await fetchWithTimeout(
        "https://api.siliconflow.com/v1/video/status",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${keys[0]}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ requestId: siliconRequestId }),
        },
        10_000
      );
      if (!res.ok) return NextResponse.json({ status: "fallback_motion" });

      const data = (await res.json()) as {
        status?: string;
        results?: { videos?: Array<{ url?: string }> };
      };
      if (data.status === "Succeed") {
        const videoUrl = data.results?.videos?.[0]?.url;
        if (videoUrl) {
          const dl = await fetchWithTimeout(videoUrl, {}, 20_000);
          if (dl.ok) {
            const buf = await dl.arrayBuffer();
            return NextResponse.json({
              status: "done",
              provider: "siliconflow-wan",
              videoDataUrl: `data:video/mp4;base64,${Buffer.from(buf).toString("base64")}`,
            });
          }
        }
        return NextResponse.json({ status: "fallback_motion" });
      }
      if (data.status === "Failed") {
        return NextResponse.json({ status: "fallback_motion" });
      }
      return NextResponse.json({ status: "pending", siliconRequestId });
    }

    // D. Poll Gemini Omni
    if (interactionId) {
      const keys = getOrderedKeyPool("gemini_video", process.env.GEMINI_API_KEY);
      if (keys.length === 0) {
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
    }

    return NextResponse.json({ status: "fallback_motion" });
  } catch {
    return NextResponse.json({ status: "fallback_motion" });
  }
}
