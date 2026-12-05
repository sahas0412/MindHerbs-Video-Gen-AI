import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import {
  ANIMATION_STYLES,
  STYLE_METADATA,
  type AnimationStyle,
} from "@/lib/types";

export const maxDuration = 60;

const AI_HORDE_ENDPOINT = "https://aihorde.net/api/v2";
const AI_HORDE_ANON_KEY = "0000000000";

const postSchema = z.object({
  imageUrl: z.string().url(),
  prompt: z.string().min(1).max(1000),
  seed: z.number().int().positive().optional(),
  style: z.enum(ANIMATION_STYLES).optional(),
});

let zeroGpuCooldownUntil = 0;
let pollinationsCooldownUntil = 0;
let geminiImageCooldownUntil = 0;
let hordeSubmitLock: Promise<void> = Promise.resolve();
let lastHordeSubmitAt = 0;

async function acquireHordeSubmitSlot(): Promise<void> {
  let release!: () => void;
  const previous = hordeSubmitLock;
  hordeSubmitLock = new Promise<void>((resolve) => {
    release = resolve;
  });

  await previous;
  const elapsed = Date.now() - lastHordeSubmitAt;
  if (elapsed < 1150) {
    await new Promise((r) => setTimeout(r, 1150 - elapsed));
  }
  lastHordeSubmitAt = Date.now();
  release();
}

function isAllowedProxyUrl(urlString: string): boolean {
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== "https:") return false;
    if (
      parsed.hostname === "image.pollinations.ai" &&
      parsed.pathname.startsWith("/prompt/")
    ) {
      return true;
    }
    if (
      parsed.hostname.endsWith(".hf.space") ||
      parsed.hostname.endsWith(".r2.cloudflarestorage.com") ||
      parsed.hostname === "aihorde.net" ||
      parsed.hostname.endsWith(".aihorde.net")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function tryHuggingFaceFlux(
  prompt: string,
  seed = 42
): Promise<{ ok: true; dataUrl: string } | { ok: false }> {
  const hfToken = process.env.HF_TOKEN?.trim();
  if (!hfToken && Date.now() < zeroGpuCooldownUntil) {
    return { ok: false };
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (hfToken) {
    headers.Authorization = `Bearer ${hfToken}`;
  }

  try {
    const submitRes = await fetch(
      "https://black-forest-labs-flux-1-schnell.hf.space/gradio_api/call/infer",
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          data: [prompt, seed, false, 1280, 720, 4],
        }),
        signal: AbortSignal.timeout(10_000),
      }
    );

    if (!submitRes.ok) {
      if (submitRes.status === 429) {
        zeroGpuCooldownUntil = Date.now() + 90_000;
      }
      return { ok: false };
    }

    const { event_id } = (await submitRes.json()) as { event_id?: string };
    if (!event_id) return { ok: false };

    const sseRes = await fetch(
      `https://black-forest-labs-flux-1-schnell.hf.space/gradio_api/call/infer/${event_id}`,
      {
        headers: hfToken ? { Authorization: `Bearer ${hfToken}` } : {},
        signal: AbortSignal.timeout(22_000),
      }
    );

    if (!sseRes.ok) return { ok: false };
    const sseText = await sseRes.text();

    if (/ZeroGPU quota exceeded|event:\s*error/i.test(sseText)) {
      zeroGpuCooldownUntil = Date.now() + 90_000;
      return { ok: false };
    }

    const urlMatch = sseText.match(/https:\/\/[^\s"\\]+\.(?:webp|png|jpg|jpeg)/i);
    if (!urlMatch) return { ok: false };

    const imgRes = await fetch(urlMatch[0], {
      headers: hfToken ? { Authorization: `Bearer ${hfToken}` } : {},
      signal: AbortSignal.timeout(12_000),
    });
    if (!imgRes.ok) return { ok: false };

    const contentType = imgRes.headers.get("content-type") ?? "image/webp";
    const buf = await imgRes.arrayBuffer();
    if (buf.byteLength < 2000) return { ok: false };

    return {
      ok: true,
      dataUrl: `data:${contentType};base64,${Buffer.from(buf).toString("base64")}`,
    };
  } catch {
    return { ok: false };
  }
}

async function tryPollinations(
  imageUrl: string,
  prompt: string,
  seed = 42
): Promise<{ ok: true; dataUrl: string } | { ok: false }> {
  const pollinationsKey = process.env.POLLINATIONS_API_KEY?.trim();

  // Prefer gen.pollinations.ai (true FLUX model) when key is provided
  if (pollinationsKey) {
    try {
      const genUrl = `https://gen.pollinations.ai/image/${encodeURIComponent(
        prompt
      )}?width=1280&height=720&model=flux&nologo=true&seed=${seed}`;
      const res = await fetch(genUrl, {
        headers: {
          Authorization: `Bearer ${pollinationsKey}`,
          Accept: "image/*,*/*;q=0.8",
        },
        signal: AbortSignal.timeout(18_000),
      });
      const contentType = res.headers.get("content-type") ?? "";
      if (res.ok && contentType.startsWith("image/")) {
        const buf = await res.arrayBuffer();
        if (buf.byteLength > 2000) {
          return {
            ok: true,
            dataUrl: `data:${contentType};base64,${Buffer.from(buf).toString("base64")}`,
          };
        }
      }
    } catch {
      // fall through
    }
  }

  if (Date.now() < pollinationsCooldownUntil) {
    return { ok: false };
  }

  let parsed: URL;
  try {
    parsed = new URL(imageUrl);
  } catch {
    return { ok: false };
  }

  if (
    parsed.origin !== "https://image.pollinations.ai" ||
    !parsed.pathname.startsWith("/prompt/")
  ) {
    return { ok: false };
  }

  try {
    const res = await fetch(parsed.toString(), {
      headers: { Accept: "image/*,*/*;q=0.8" },
      signal: AbortSignal.timeout(14_000),
    });

    const contentType = res.headers.get("content-type") ?? "";
    const modelUsed = res.headers.get("x-model-used") ?? "";

    if (!res.ok || !contentType.startsWith("image/")) {
      pollinationsCooldownUntil = Date.now() + 50_000;
      return { ok: false };
    }

    // If Pollinations silently downgraded to low-quality 'sana' during free tier, reject if possible
    if (modelUsed === "sana" && !pollinationsKey) {
      pollinationsCooldownUntil = Date.now() + 50_000;
    }

    const buf = await res.arrayBuffer();
    if (buf.byteLength < 2000) return { ok: false };

    return {
      ok: true,
      dataUrl: `data:${contentType};base64,${Buffer.from(buf).toString("base64")}`,
    };
  } catch {
    pollinationsCooldownUntil = Date.now() + 45_000;
    return { ok: false };
  }
}

async function tryGeminiImage(
  prompt: string
): Promise<{ ok: true; dataUrl: string } | { ok: false }> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || Date.now() < geminiImageCooldownUntil) {
    return { ok: false };
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { apiVersion: "v1beta" },
    });
    const interaction = await ai.interactions.create(
      {
        model: "gemini-nano-banana-2.1",
        input: prompt,
        response_format: {
          type: "image",
          mime_type: "image/jpeg",
          aspect_ratio: "16:9",
        },
        store: false,
      },
      {
        timeout_ms: 16_000,
        retries: { strategy: "none" },
      }
    );

    const img = interaction.output_image;
    if (img?.data) {
      const mime = img.mime_type || "image/jpeg";
      return { ok: true, dataUrl: `data:${mime};base64,${img.data}` };
    }
    return { ok: false };
  } catch (err: unknown) {
    const status =
      typeof err === "object" &&
      err !== null &&
      "status" in err &&
      typeof (err as { status: unknown }).status === "number"
        ? (err as { status: number }).status
        : 500;
    if (status === 429 || status === 403) {
      geminiImageCooldownUntil = Date.now() + 300_000;
    }
    return { ok: false };
  }
}

function buildCuratedHordePrompt(prompt: string): string {
  const cleaned = prompt.replace(/\s+/g, " ").trim();
  const negative =
    "ugly, deformed, distorted, mutated, extra limbs, extra fingers, bad anatomy, blurry, low quality, cropped, text, watermark, signature";
  return `${cleaned}, masterpiece, sharp focus ### ${negative}`.slice(0, 950);
}

async function getAvailableCuratedModels(
  preferred: string[]
): Promise<string[]> {
  try {
    const res = await fetch(`${AI_HORDE_ENDPOINT}/status/models?type=image`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return preferred;
    const online = (await res.json()) as Array<{
      name: string;
      count: number;
      eta: number;
    }>;

    const onlineMap = new Map(online.map((m) => [m.name, m]));
    const fastPreferred = preferred.filter((name) => {
      const m = onlineMap.get(name);
      return m && m.count > 0 && m.eta <= 120;
    });

    if (fastPreferred.length > 0) return fastPreferred;

    // Fallback to any non-base-SD1.5, non-inpainting online models with low wait time
    const fastGeneral = online
      .filter(
        (m) =>
          m.count > 0 &&
          m.eta <= 60 &&
          !/inpaint|stable_diffusion|pix2pix|controlnet|babes|furry/i.test(m.name)
      )
      .sort((a, b) => a.eta - b.eta || b.count - a.count)
      .slice(0, 12)
      .map((m) => m.name);

    return fastGeneral.length > 0 ? fastGeneral : preferred;
  } catch {
    return preferred;
  }
}

async function submitCuratedAiHordeJob(
  prompt: string,
  seed?: number,
  style?: AnimationStyle
): Promise<string | null> {
  const hordeApiKey =
    process.env.AI_HORDE_API_KEY?.trim() || AI_HORDE_ANON_KEY;

  const preferred = style
    ? STYLE_METADATA[style].hordeModels
    : STYLE_METADATA["3D Pixar / Disney Animation"].hordeModels;
  const models = await getAvailableCuratedModels(preferred);

  for (let attempt = 0; attempt < 2; attempt++) {
    await acquireHordeSubmitSlot();

    try {
      const res = await fetch(`${AI_HORDE_ENDPOINT}/generate/async`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: hordeApiKey,
          "Client-Agent": "MindHerbsAIVideoGenerator:2.0:web",
        },
        body: JSON.stringify({
          prompt: buildCuratedHordePrompt(prompt),
          params: {
            width: 576,
            height: 320,
            steps: 20,
            n: 1,
            sampler_name: "k_dpmpp_2m",
            karras: true,
            cfg_scale: 7.5,
            ...(seed ? { seed: String(seed) } : {}),
          },
          models,
          nsfw: false,
          censor_nsfw: true,
          r2: true,
        }),
        signal: AbortSignal.timeout(10_000),
      });

      if (res.ok) {
        const data = (await res.json()) as { id?: string };
        if (data.id) return data.id;
      }

      if (res.status !== 429 && res.status < 500) {
        return null;
      }
      await new Promise((r) => setTimeout(r, 1500));
    } catch {
      await new Promise((r) => setTimeout(r, 1200));
    }
  }

  return null;
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const parsed = postSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid scene image request." },
        { status: 400 }
      );
    }

    const { imageUrl, prompt, seed, style } = parsed.data;

    // 1. Gemini Nano Banana (Paid Tier) if unlocked
    const geminiResult = await tryGeminiImage(prompt);
    if (geminiResult.ok) {
      return NextResponse.json({
        status: "done",
        provider: "gemini",
        dataUrl: geminiResult.dataUrl,
      });
    }

    // 2. Hugging Face FLUX.1-schnell (1280x720 crisp HD)
    const fluxResult = await tryHuggingFaceFlux(prompt, seed);
    if (fluxResult.ok) {
      return NextResponse.json({
        status: "done",
        provider: "flux",
        dataUrl: fluxResult.dataUrl,
      });
    }

    // 3. Pollinations (gen.pollinations.ai FLUX if key set, or classic API when available)
    const pollinationsResult = await tryPollinations(imageUrl, prompt, seed);
    if (pollinationsResult.ok) {
      return NextResponse.json({
        status: "done",
        provider: "pollinations",
        dataUrl: pollinationsResult.dataUrl,
      });
    }

    // 4. Curated quality AI Horde models (no raw SD 1.5!)
    const jobId = await submitCuratedAiHordeJob(prompt, seed, style);
    if (jobId) {
      return NextResponse.json({
        status: "pending",
        provider: "horde",
        jobId,
      });
    }

    return NextResponse.json(
      { error: "Image services are busy right now. Please click Regenerate in a moment." },
      { status: 503 }
    );
  } catch (err) {
    console.error("[/api/scene-image] POST error:", err);
    return NextResponse.json(
      { error: "Failed to start scene visual generation." },
      { status: 500 }
    );
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const jobId = searchParams.get("jobId");
  const proxyUrl = searchParams.get("proxyUrl");

  try {
    if (proxyUrl) {
      if (!isAllowedProxyUrl(proxyUrl)) {
        return NextResponse.json(
          { error: "Image host is not allowed." },
          { status: 403 }
        );
      }

      const upstream = await fetch(proxyUrl, {
        headers: { Accept: "image/*,*/*;q=0.8" },
        signal: AbortSignal.timeout(15_000),
      });

      if (!upstream.ok) {
        return NextResponse.json(
          { error: `Image download failed (${upstream.status}).` },
          { status: upstream.status }
        );
      }

      const contentType =
        upstream.headers.get("content-type") ?? "image/webp";
      const buf = await upstream.arrayBuffer();

      return new NextResponse(buf, {
        status: 200,
        headers: {
          "Content-Type": contentType,
          "Cache-Control": "public, max-age=86400",
          "Access-Control-Allow-Origin": "*",
        },
      });
    }

    if (jobId) {
      if (!/^[a-zA-Z0-9-]{8,64}$/.test(jobId)) {
        return NextResponse.json({ error: "Invalid jobId." }, { status: 400 });
      }

      const checkRes = await fetch(
        `${AI_HORDE_ENDPOINT}/generate/check/${jobId}`,
        { signal: AbortSignal.timeout(8_000) }
      );
      if (!checkRes.ok) {
        return NextResponse.json({ status: "error" }, { status: 200 });
      }

      const checkData = (await checkRes.json()) as {
        done?: boolean;
        faulted?: boolean;
        is_possible?: boolean;
        wait_time?: number;
      };

      if (checkData.faulted || checkData.is_possible === false) {
        return NextResponse.json({ status: "error" }, { status: 200 });
      }

      if (!checkData.done) {
        return NextResponse.json({
          status: "pending",
          waitTime: checkData.wait_time ?? 5,
        });
      }

      const statusRes = await fetch(
        `${AI_HORDE_ENDPOINT}/generate/status/${jobId}`,
        { signal: AbortSignal.timeout(8_000) }
      );
      if (!statusRes.ok) {
        return NextResponse.json({ status: "error" }, { status: 200 });
      }

      const statusData = (await statusRes.json()) as {
        generations?: Array<{ img?: string }>;
      };
      const imgUrl = statusData.generations?.[0]?.img;

      if (!imgUrl) {
        return NextResponse.json({ status: "error" }, { status: 200 });
      }

      if (imgUrl.startsWith("http")) {
        return NextResponse.json({
          status: "done",
          proxyUrl: `/api/scene-image?proxyUrl=${encodeURIComponent(imgUrl)}`,
        });
      }

      const dataUrl = imgUrl.startsWith("data:")
        ? imgUrl
        : `data:image/webp;base64,${imgUrl}`;

      return NextResponse.json({
        status: "done",
        dataUrl,
      });
    }

    return NextResponse.json(
      { error: "Missing jobId or proxyUrl query parameter." },
      { status: 400 }
    );
  } catch (err) {
    console.error("[/api/scene-image] GET error:", err);
    return NextResponse.json(
      { error: "Failed to check or proxy scene image." },
      { status: 502 }
    );
  }
}
