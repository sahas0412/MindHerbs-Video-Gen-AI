import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import {
  ANIME_HORDE_MODELS,
  ILLUSTRATION_HORDE_MODELS,
  IMAGE_STYLES,
  REALISTIC_HORDE_MODELS,
  getAspectDimensions,
  type AspectRatio,
  type ImageStyle,
} from "@/lib/types";
import {
  fetchWithTimeout,
  getOrderedKeyPool,
  isEndpointCoolingDown,
  isKeyCoolingDown,
  markEndpointCooldown,
  markKeyCooldown,
} from "@/lib/keyPool";

export const maxDuration = 60;

const AI_HORDE_ENDPOINT = "https://aihorde.net/api/v2";

const postSchema = z.object({
  fallbackUrl: z.string().url().optional(),
  prompt: z.string().min(1).max(1400),
  subjectAnchor: z.string().max(400).optional(),
  style: z.enum(["realistic", "ghibli", "illustration"]).default("realistic"),
  seed: z.number().int().positive().optional(),
  aspectRatio: z.enum(["16:9", "9:16"]).default("16:9"),
});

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

function buildEnforcedStyledPrompt(
  prompt: string,
  subjectAnchor: string | undefined,
  style: ImageStyle
): string {
  const cleanPrompt = prompt.replace(/\s+/g, " ").trim();
  const cleanAnchor = subjectAnchor?.replace(/\s+/g, " ").trim() ?? "";
  const styleMeta = IMAGE_STYLES[style];

  let assembled = cleanPrompt;
  if (
    cleanAnchor &&
    !cleanPrompt.toLowerCase().includes(cleanAnchor.slice(0, 20).toLowerCase())
  ) {
    assembled = `${cleanAnchor}, ${cleanPrompt}`;
  }

  const checkKeyword =
    style === "realistic"
      ? "photorealistic"
      : style === "ghibli"
        ? "studio ghibli"
        : "illustration";

  if (!assembled.toLowerCase().includes(checkKeyword)) {
    assembled = `${assembled}, ${styleMeta.promptSuffix}`;
  }

  return assembled.slice(0, 780);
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

async function tryGeminiNanoBananaPool(
  prompt: string,
  aspectRatio: AspectRatio
): Promise<{ ok: true; dataUrl: string; provider: string } | { ok: false }> {
  const keys = getOrderedKeyPool("gemini", process.env.GEMINI_API_KEY);
  if (keys.length === 0) return { ok: false };

  const nanoModels = ["gemini-nano-banana-3", "gemini-nano-banana-2.1"];

  for (const apiKey of keys) {
    if (isKeyCoolingDown("gemini_nano_banana", apiKey)) continue;
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { apiVersion: "v1beta" },
    });

    for (const model of nanoModels) {
      try {
        const interaction = await ai.interactions.create(
          {
            model,
            input: `${prompt}, ${aspectRatio === "9:16" ? "vertical 9:16 aspect ratio" : "widescreen 16:9 aspect ratio"}`,
            response_modalities: ["image"],
            store: false,
          },
          { timeout_ms: 22_000, retries: { strategy: "none" } }
        );
        const img = interaction.output_image;
        if (img?.data) {
          const mime = img.mime_type || "image/png";
          return {
            ok: true,
            provider: model,
            dataUrl: `data:${mime};base64,${img.data}`,
          };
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
          markKeyCooldown("gemini_nano_banana", apiKey, 600_000);
          break;
        }
      }
    }
  }

  return { ok: false };
}

async function tryCloudflareWorkersAi(
  prompt: string,
  seed: number,
  aspectRatio: AspectRatio
): Promise<{ ok: true; dataUrl: string } | { ok: false }> {
  const accounts = getOrderedKeyPool(
    "cf_account",
    process.env.CLOUDFLARE_ACCOUNT_ID
  );
  const tokens = getOrderedKeyPool(
    "cf_token",
    process.env.CLOUDFLARE_API_TOKEN
  );
  if (accounts.length === 0 || tokens.length === 0) {
    return { ok: false };
  }

  const { cfWidth, cfHeight } = getAspectDimensions(aspectRatio);
  const accountId = accounts[0];

  for (const token of tokens) {
    if (isKeyCoolingDown("cf_token", token)) continue;
    try {
      const res = await fetchWithTimeout(
        `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/black-forest-labs/flux-1-schnell`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            prompt,
            steps: 6,
            seed,
            width: cfWidth,
            height: cfHeight,
          }),
        },
        25_000
      );

      if (!res.ok) {
        if (res.status === 429 || res.status === 401 || res.status === 403) {
          markKeyCooldown("cf_token", token, 90_000);
        }
        continue;
      }

      const contentType = res.headers.get("content-type") ?? "";
      if (contentType.startsWith("image/")) {
        const buf = await res.arrayBuffer();
        if (buf.byteLength > 4000) {
          return {
            ok: true,
            dataUrl: `data:${contentType};base64,${Buffer.from(buf).toString("base64")}`,
          };
        }
      }

      const data = (await res.json()) as {
        result?: { image?: string };
      };
      if (data.result?.image) {
        return {
          ok: true,
          dataUrl: `data:image/jpeg;base64,${data.result.image}`,
        };
      }
    } catch {
      markKeyCooldown("cf_token", token, 45_000);
    }
  }

  return { ok: false };
}

async function tryFalImagePool(
  prompt: string,
  seed: number,
  aspectRatio: AspectRatio
): Promise<{ ok: true; dataUrl: string; provider: string } | { ok: false }> {
  const keys = getOrderedKeyPool("fal", process.env.FAL_KEY);
  if (keys.length === 0) return { ok: false };
  const imageSize = aspectRatio === "9:16" ? "portrait_16_9" : "landscape_16_9";

  for (const key of keys) {
    if (isKeyCoolingDown("fal", key)) continue;
    for (const [endpoint, label, steps] of [
      ["https://fal.run/fal-ai/flux/dev", "fal-flux-dev", 28],
      ["https://fal.run/fal-ai/flux/schnell", "fal-flux-schnell", 4],
    ] as const) {
      try {
        const res = await fetchWithTimeout(
          endpoint,
          {
            method: "POST",
            headers: {
              Authorization: `Key ${key}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              prompt,
              image_size: imageSize,
              num_inference_steps: steps,
              guidance_scale: 3.5,
              seed,
            }),
          },
          28_000
        );

        if (!res.ok) {
          if (res.status === 401 || res.status === 402 || res.status === 429) {
            markKeyCooldown("fal", key, 300_000);
            break;
          }
          continue;
        }

        const data = (await res.json()) as {
          images?: Array<{ url?: string; content_type?: string }>;
        };
        const imgUrl = data.images?.[0]?.url;
        if (!imgUrl) continue;

        const imgRes = await fetchWithTimeout(imgUrl, {}, 12_000);
        if (!imgRes.ok) continue;
        const buf = await imgRes.arrayBuffer();
        const ct =
          imgRes.headers.get("content-type") ??
          data.images?.[0]?.content_type ??
          "image/jpeg";
        if (buf.byteLength > 4000) {
          return {
            ok: true,
            provider: label,
            dataUrl: `data:${ct};base64,${Buffer.from(buf).toString("base64")}`,
          };
        }
      } catch {
        markKeyCooldown("fal", key, 60_000);
      }
    }
  }

  return { ok: false };
}

async function trySiliconFlowImagePool(
  prompt: string,
  seed: number,
  aspectRatio: AspectRatio
): Promise<{ ok: true; dataUrl: string; provider: string } | { ok: false }> {
  const keys = getOrderedKeyPool("siliconflow", process.env.SILICONFLOW_API_KEY);
  if (keys.length === 0) return { ok: false };
  const imageSize = aspectRatio === "9:16" ? "720x1280" : "1280x720";

  for (const key of keys) {
    if (isKeyCoolingDown("siliconflow", key)) continue;
    for (const [model, steps] of [
      ["black-forest-labs/FLUX.1-dev", 24],
      ["black-forest-labs/FLUX.1-schnell", 4],
    ] as const) {
      try {
        const res = await fetchWithTimeout(
          "https://api.siliconflow.com/v1/images/generations",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${key}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model,
              prompt,
              image_size: imageSize,
              num_inference_steps: steps,
              seed,
            }),
          },
          24_000
        );

        if (!res.ok) {
          if (res.status === 401 || res.status === 402 || res.status === 429) {
            markKeyCooldown("siliconflow", key, 300_000);
            break;
          }
          continue;
        }

        const data = (await res.json()) as {
          images?: Array<{ url?: string }>;
          data?: Array<{ url?: string; b64_json?: string }>;
        };
        const b64 = data.data?.[0]?.b64_json;
        if (b64) {
          return {
            ok: true,
            provider: "siliconflow-flux",
            dataUrl: `data:image/png;base64,${b64}`,
          };
        }
        const imgUrl = data.images?.[0]?.url ?? data.data?.[0]?.url;
        if (imgUrl) {
          const imgRes = await fetchWithTimeout(imgUrl, {}, 12_000);
          if (imgRes.ok) {
            const buf = await imgRes.arrayBuffer();
            const ct = imgRes.headers.get("content-type") ?? "image/jpeg";
            if (buf.byteLength > 4000) {
              return {
                ok: true,
                provider: "siliconflow-flux",
                dataUrl: `data:${ct};base64,${Buffer.from(buf).toString("base64")}`,
              };
            }
          }
        }
      } catch {
        markKeyCooldown("siliconflow", key, 60_000);
      }
    }
  }

  return { ok: false };
}

async function runGradioImageSpace(
  spaceName: string,
  baseUrl: string,
  endpoint: string,
  data: unknown[],
  token: string | null,
  timeoutMs = 30_000
): Promise<
  | { ok: true; dataUrl: string; provider: string }
  | { ok: false; quotaExceeded?: boolean }
> {
  if (isEndpointCoolingDown(`hf_img:${spaceName}`)) {
    return { ok: false };
  }

  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    const submitRes = await fetchWithTimeout(
      `${baseUrl}/gradio_api/call/${endpoint}`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ data }),
      },
      9_000
    );

    if (!submitRes.ok) {
      markEndpointCooldown(`hf_img:${spaceName}`, 90_000);
      return { ok: false };
    }

    const { event_id } = (await submitRes.json()) as { event_id?: string };
    if (!event_id) return { ok: false };

    const sseRes = await fetchWithTimeout(
      `${baseUrl}/gradio_api/call/${endpoint}/${event_id}`,
      { headers: token ? { Authorization: `Bearer ${token}` } : {} },
      timeoutMs
    );
    if (!sseRes.ok) return { ok: false };

    const sseText = await sseRes.text();
    if (/ZeroGPU quota exceeded/i.test(sseText)) {
      return { ok: false, quotaExceeded: true };
    }
    if (/event:\s*error/i.test(sseText)) {
      markEndpointCooldown(`hf_img:${spaceName}`, 90_000);
      return { ok: false };
    }

    const match = sseText.match(
      /https:\/\/[^\s"\\]+\.(?:png|webp|jpg|jpeg)/i
    );
    if (!match) return { ok: false };

    const imgRes = await fetchWithTimeout(
      match[0],
      { headers: token ? { Authorization: `Bearer ${token}` } : {} },
      12_000
    );
    if (!imgRes.ok) return { ok: false };

    const buf = await imgRes.arrayBuffer();
    const imgCt = imgRes.headers.get("content-type") ?? "image/png";
    if (buf.byteLength > 8000) {
      return {
        ok: true,
        provider: spaceName,
        dataUrl: `data:${imgCt};base64,${Buffer.from(buf).toString("base64")}`,
      };
    }
  } catch {
    // try next Space cleanly
  }

  return { ok: false };
}

async function tryHuggingFaceHqImagePool(
  prompt: string,
  seed: number,
  aspectRatio: AspectRatio,
  style: ImageStyle
): Promise<{ ok: true; dataUrl: string; provider: string } | { ok: false }> {
  const { zImageWidth, zImageHeight, fluxWidth, fluxHeight } =
    getAspectDimensions(aspectRatio);
  const tokens = getOrderedKeyPool("hf", process.env.HF_TOKEN);
  const tongyiRes =
    aspectRatio === "9:16" ? "720x1280 ( 9:16 )" : "1280x720 ( 16:9 )";

  const zImagePrimary = {
    name: "hf-z-image-turbo",
    url: "https://mrfakename-z-image-turbo.hf.space",
    ep: "generate_image",
    payload: [prompt, zImageHeight, zImageWidth, 9, seed, false],
    timeout: 24_000,
  };
  const zImageAlt = {
    name: "hf-z-image-turbo-alt",
    url: "https://laruss5-z-image-turbo.hf.space",
    ep: "generate_image",
    payload: [prompt, zImageHeight, zImageWidth, 9, seed, false],
    timeout: 24_000,
  };
  const tongyiSpace = {
    name: "hf-tongyi-z-image",
    url: "https://tongyi-mai-z-image-turbo.hf.space",
    ep: "generate",
    payload: [prompt, tongyiRes, seed, 8, 3, false, []],
    timeout: 24_000,
  };
  const kreaDevSpace = {
    name: "hf-flux-1-krea-dev",
    url: "https://black-forest-labs-flux-1-krea-dev.hf.space",
    ep: "infer",
    payload: [prompt, seed, false, fluxWidth, fluxHeight, 4.5, 26],
    timeout: 36_000,
  };
  const fluxDevSpace = {
    name: "hf-flux-1-dev",
    url: "https://black-forest-labs-flux-1-dev.hf.space",
    ep: "infer",
    payload: [prompt, seed, false, fluxWidth, fluxHeight, 3.5, 26],
    timeout: 32_000,
  };

  // Prioritize Krea-dev + Z-Image-Turbo for photorealism; Z-Image-Turbo + FLUX.1-dev for Ghibli & Illustration
  const orderedSpaces =
    style === "realistic"
      ? [kreaDevSpace, zImagePrimary, fluxDevSpace, zImageAlt, tongyiSpace]
      : [zImagePrimary, zImageAlt, tongyiSpace, fluxDevSpace, kreaDevSpace];

  for (const token of tokens) {
    if (isKeyCoolingDown("hf_zerogpu_img", token)) continue;

    for (const spec of orderedSpaces) {
      const res = await runGradioImageSpace(
        spec.name,
        spec.url,
        spec.ep,
        spec.payload,
        token,
        spec.timeout
      );
      if (res.ok) return res;
      if (res.quotaExceeded) {
        markKeyCooldown("hf_zerogpu_img", token, 900_000);
        break;
      }
    }
  }

  return { ok: false };
}

async function tryPollinationsKeyedPool(
  prompt: string,
  seed: number,
  aspectRatio: AspectRatio,
  style: ImageStyle
): Promise<{ ok: true; dataUrl: string; provider: string } | { ok: false }> {
  const { width, height } = getAspectDimensions(aspectRatio);
  const keys = getOrderedKeyPool(
    "pollinations",
    process.env.POLLINATIONS_API_KEY
  );
  if (keys.length === 0) return { ok: false };

  const paidModels = ["google/gemini-nano-banana-3", "bytedance-seed/seedream-5-5"];
  const freeGrantModels =
    style === "ghibli"
      ? ["tongyi-mai/z-image-turbo", "openmoss/moss-image", "flux"]
      : ["openmoss/moss-image", "tongyi-mai/z-image-turbo", "flux"];

  for (const key of keys) {
    if (isKeyCoolingDown("pollinations", key)) continue;

    // 1. Optional Nano Banana 3 / Seedream 5.5 if paid Pollen credits are topped up
    if (!isKeyCoolingDown("pollinations_paid", key)) {
      for (const paidModel of paidModels) {
        try {
          const genUrl = `https://gen.pollinations.ai/image/${encodeURIComponent(
            prompt
          )}?width=${width}&height=${height}&model=${encodeURIComponent(paidModel)}&nologo=true&seed=${seed}`;
          const res = await fetchWithTimeout(
            genUrl,
            {
              headers: {
                Authorization: `Bearer ${key}`,
                Accept: "image/*,*/*;q=0.8",
              },
            },
            26_000
          );
          const ct = res.headers.get("content-type") ?? "";
          if (res.ok && ct.startsWith("image/")) {
            const buf = await res.arrayBuffer();
            if (buf.byteLength > 10_000) {
              return {
                ok: true,
                provider: paidModel.split("/").pop() || "nano-banana-3",
                dataUrl: `data:${ct};base64,${Buffer.from(buf).toString("base64")}`,
              };
            }
          } else if (res.status === 402) {
            markKeyCooldown("pollinations_paid", key, 600_000);
            break;
          }
        } catch {
          markKeyCooldown("pollinations_paid", key, 120_000);
          break;
        }
      }
    }

    // 2. High-detail 1920x1080 free-grant models: OpenMOSS Moss-Image -> Z-Image-Turbo -> FLUX
    for (const modelName of freeGrantModels) {
      try {
        const genUrl = `https://gen.pollinations.ai/image/${encodeURIComponent(
          prompt
        )}?width=${width}&height=${height}&model=${encodeURIComponent(modelName)}&nologo=true&seed=${seed}`;
        const res = await fetchWithTimeout(
          genUrl,
          {
            headers: {
              Authorization: `Bearer ${key}`,
              Accept: "image/*,*/*;q=0.8",
            },
          },
          28_000
        );
        const ct = res.headers.get("content-type") ?? "";
        if (res.ok && ct.startsWith("image/")) {
          const buf = await res.arrayBuffer();
          if (buf.byteLength > 10_000) {
            return {
              ok: true,
              provider: modelName.split("/").pop() || modelName,
              dataUrl: `data:${ct};base64,${Buffer.from(buf).toString("base64")}`,
            };
          }
        } else if (res.status === 401 || res.status === 403 || res.status === 429) {
          markKeyCooldown("pollinations", key, 180_000);
          break;
        }
      } catch {
        markKeyCooldown("pollinations", key, 45_000);
      }
    }
  }

  return { ok: false };
}

async function getStyleHordeModels(style: ImageStyle): Promise<string[]> {
  const preferred =
    style === "realistic"
      ? REALISTIC_HORDE_MODELS
      : style === "ghibli"
        ? ANIME_HORDE_MODELS
        : ILLUSTRATION_HORDE_MODELS;

  const pattern =
    style === "realistic"
      ? /juggernaut|albedo|realvis|realistic|epicrealism|cyberrealistic|dreamshaper xl/i
      : style === "ghibli"
        ? /pony|anime|counterfeit|any|ghibli|camellia|eimis|duchaiten|elysium/i
        : /dreamshaper|albedo|pony|deliberate|samkuvshinov|illustration|counterfeit/i;

  try {
    const res = await fetchWithTimeout(
      `${AI_HORDE_ENDPOINT}/status/models?type=image`,
      {},
      5_000
    );
    if (!res.ok) return preferred;
    const online = (await res.json()) as Array<{
      name: string;
      count: number;
      eta: number;
    }>;
    const map = new Map(online.map((m) => [m.name, m]));
    const fastPreferred = preferred.filter((name) => {
      const m = map.get(name);
      return m && m.count > 0 && m.eta <= 35;
    });

    const onlineMatched = online
      .filter(
        (m) =>
          m.count > 0 &&
          m.eta <= 35 &&
          pattern.test(m.name) &&
          !/inpaint/i.test(m.name)
      )
      .sort((a, b) => a.eta - b.eta)
      .map((m) => m.name);

    const merged = Array.from(new Set([...fastPreferred, ...onlineMatched])).slice(
      0,
      8
    );

    return merged.length > 0 ? merged : preferred;
  } catch {
    return preferred;
  }
}

async function submitStyleHordeJob(
  prompt: string,
  seed: number,
  aspectRatio: AspectRatio,
  style: ImageStyle
): Promise<string | null> {
  const keys = getOrderedKeyPool("horde", process.env.AI_HORDE_API_KEY);
  const apiKey = keys[0] || "0000000000";
  const { hordeWidth, hordeHeight } = getAspectDimensions(aspectRatio);
  const models = await getStyleHordeModels(style);
  const negative = IMAGE_STYLES[style].negativePrompt;

  await acquireHordeSubmitSlot();

  try {
    const res = await fetchWithTimeout(
      `${AI_HORDE_ENDPOINT}/generate/async`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: apiKey,
          "Client-Agent": "MindHerbsImageStudio:4.0:web",
        },
        body: JSON.stringify({
          prompt: `${prompt} ### ${negative}`.slice(0, 1050),
          params: {
            width: hordeWidth,
            height: hordeHeight,
            steps: 26,
            n: 1,
            sampler_name: "k_dpmpp_2m",
            karras: true,
            cfg_scale: style === "realistic" ? 6.5 : 7.5,
            seed: String(seed),
          },
          models,
          nsfw: false,
          censor_nsfw: true,
          r2: true,
        }),
      },
      12_000
    );

    if (!res.ok) return null;
    const data = (await res.json()) as { id?: string };
    return data.id ?? null;
  } catch {
    return null;
  }
}

async function tryPollinationsAnonymousFallback(
  prompt: string,
  seed: number,
  aspectRatio: AspectRatio,
  fallbackUrl?: string
): Promise<{ ok: true; dataUrl: string } | { ok: false }> {
  if (isEndpointCoolingDown("pollinations_anon")) {
    return { ok: false };
  }
  const { width, height } = getAspectDimensions(aspectRatio);
  const anonUrl =
    fallbackUrl &&
    fallbackUrl.startsWith("https://image.pollinations.ai/prompt/") &&
    fallbackUrl.length < 950
      ? fallbackUrl
      : `https://image.pollinations.ai/prompt/${encodeURIComponent(
          prompt.slice(0, 420)
        )}?width=${width}&height=${height}&nologo=true&seed=${seed}`;

  try {
    const res = await fetchWithTimeout(
      anonUrl,
      { headers: { Accept: "image/*,*/*;q=0.8" } },
      22_000
    );
    const ct = res.headers.get("content-type") ?? "";
    if (res.ok && ct.startsWith("image/")) {
      const buf = await res.arrayBuffer();
      if (buf.byteLength > 12_000) {
        return {
          ok: true,
          dataUrl: `data:${ct};base64,${Buffer.from(buf).toString("base64")}`,
        };
      }
    }
    if (res.status === 429) {
      markEndpointCooldown("pollinations_anon", 30_000);
    }
  } catch {
    // fall through cleanly
  }

  return { ok: false };
}

function createStyledSvgFallback(
  prompt: string,
  seed: number,
  aspectRatio: AspectRatio,
  style: ImageStyle
): string {
  const { width, height } = getAspectDimensions(aspectRatio);
  const safeExcerpt = prompt
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .slice(0, 68);

  const palette =
    style === "realistic"
      ? ["#0f172a", "#1e293b", "#f59e0b", "#64748b"]
      : style === "ghibli"
        ? ["#102542", "#1e4e79", "#f4a261", "#a8e6cf"]
        : ["#1f2041", "#4b3f72", "#e07a5f", "#81b29a"];

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${palette[0]}"/>
        <stop offset="65%" stop-color="${palette[1]}"/>
        <stop offset="100%" stop-color="${palette[2]}" stop-opacity="0.4"/>
      </linearGradient>
    </defs>
    <rect width="${width}" height="${height}" fill="url(#bg)"/>
    <circle cx="${width * 0.65}" cy="${height * 0.34}" r="${Math.min(width, height) * 0.22}" fill="${palette[2]}" opacity="0.22"/>
    <path d="M0 ${height * 0.74} Q${width * 0.35} ${height * 0.62} ${width * 0.72} ${height * 0.7} T${width} ${height * 0.65} L${width} ${height} L0 ${height} Z" fill="${palette[3]}" opacity="0.35"/>
    <text x="${width / 2}" y="${height * 0.5}" text-anchor="middle" fill="#f8fafc" opacity="0.65" font-family="sans-serif" font-size="18">${safeExcerpt}...</text>
  </svg>`;

  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const parsed = postSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid image generation request." },
        { status: 400 }
      );
    }

    const {
      fallbackUrl,
      prompt,
      subjectAnchor,
      style,
      seed = 42,
      aspectRatio,
    } = parsed.data;
    const enforcedPrompt = buildEnforcedStyledPrompt(
      prompt,
      subjectAnchor,
      style
    );

    // 0. Native Google Gemini Nano Banana Pro (when paid GEMINI_API_KEY tier is enabled)
    const nano = await tryGeminiNanoBananaPool(enforcedPrompt, aspectRatio);
    if (nano.ok) {
      return NextResponse.json({
        status: "done",
        provider: nano.provider,
        dataUrl: nano.dataUrl,
      });
    }

    // 1. Cloudflare Workers AI (@cf/black-forest-labs/flux-1-schnell)
    const cf = await tryCloudflareWorkersAi(enforcedPrompt, seed, aspectRatio);
    if (cf.ok) {
      return NextResponse.json({
        status: "done",
        provider: "cloudflare-flux",
        dataUrl: cf.dataUrl,
      });
    }

    // 2. Fal.ai FLUX.1-dev
    const fal = await tryFalImagePool(enforcedPrompt, seed, aspectRatio);
    if (fal.ok) {
      return NextResponse.json({
        status: "done",
        provider: fal.provider,
        dataUrl: fal.dataUrl,
      });
    }

    // 3. SiliconFlow FLUX.1-dev
    const sf = await trySiliconFlowImagePool(enforcedPrompt, seed, aspectRatio);
    if (sf.ok) {
      return NextResponse.json({
        status: "done",
        provider: sf.provider,
        dataUrl: sf.dataUrl,
      });
    }

    // 4. Pollinations Keyed (gen.pollinations.ai FLUX / Z-Image)
    const polKeyed = await tryPollinationsKeyedPool(
      enforcedPrompt,
      seed,
      aspectRatio,
      style
    );
    if (polKeyed.ok) {
      return NextResponse.json({
        status: "done",
        provider: polKeyed.provider,
        dataUrl: polKeyed.dataUrl,
      });
    }

    // 5. Hugging Face HQ ZeroGPU Spaces (FLUX.1-Krea-dev / Z-Image-Turbo / FLUX.1-dev)
    const hf = await tryHuggingFaceHqImagePool(
      enforcedPrompt,
      seed,
      aspectRatio,
      style
    );
    if (hf.ok) {
      return NextResponse.json({
        status: "done",
        provider: hf.provider,
        dataUrl: hf.dataUrl,
      });
    }

    // 6. AI Horde High-Res Style-Matched SDXL/1.5 (zero low-res distortion)
    const jobId = await submitStyleHordeJob(
      enforcedPrompt,
      seed,
      aspectRatio,
      style
    );
    if (jobId) {
      return NextResponse.json({
        status: "pending",
        provider: `horde-${style}`,
        jobId,
        fallbackPrompt: enforcedPrompt,
        seed,
        aspectRatio,
        style,
      });
    }

    // 7. Pollinations Anonymous Fallback
    const polAnon = await tryPollinationsAnonymousFallback(
      enforcedPrompt,
      seed,
      aspectRatio,
      fallbackUrl
    );
    if (polAnon.ok) {
      return NextResponse.json({
        status: "done",
        provider: "pollinations-anon",
        dataUrl: polAnon.dataUrl,
      });
    }

    // 8. Guaranteed Styled Safety Net
    return NextResponse.json({
      status: "done",
      provider: "mindherbs-fallback",
      dataUrl: createStyledSvgFallback(enforcedPrompt, seed, aspectRatio, style),
    });
  } catch (err) {
    console.warn("[/api/scene-image] Using safety net:", err);
    return NextResponse.json({
      status: "done",
      provider: "mindherbs-fallback",
      dataUrl: createStyledSvgFallback(
        "MindHerbs AI Artwork",
        42,
        "16:9",
        "realistic"
      ),
    });
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const jobId = searchParams.get("jobId");
  const proxyUrl = searchParams.get("proxyUrl");
  const fallbackOnly = searchParams.get("fallback") === "1";
  const fallbackPrompt = searchParams.get("prompt") ?? "MindHerbs scenic artwork";
  const aspectRatio =
    searchParams.get("aspectRatio") === "9:16" ? "9:16" : "16:9";
  const styleParam = searchParams.get("style");
  const style: ImageStyle =
    styleParam === "ghibli" || styleParam === "illustration"
      ? styleParam
      : "realistic";
  const seed = Number(searchParams.get("seed")) || 42;

  try {
    if (fallbackOnly) {
      // One last shot at anonymous Pollinations before clean styled fallback
      const polAnon = await tryPollinationsAnonymousFallback(
        fallbackPrompt,
        seed,
        aspectRatio
      );
      if (polAnon.ok) {
        return NextResponse.json({
          status: "done",
          provider: "pollinations-anon",
          dataUrl: polAnon.dataUrl,
        });
      }
      return NextResponse.json({
        status: "done",
        provider: "mindherbs-fallback",
        dataUrl: createStyledSvgFallback(
          fallbackPrompt,
          seed,
          aspectRatio,
          style
        ),
      });
    }

    if (proxyUrl) {
      if (!isAllowedProxyUrl(proxyUrl)) {
        return NextResponse.json(
          { error: "Image host is not allowed." },
          { status: 403 }
        );
      }

      const upstream = await fetchWithTimeout(
        proxyUrl,
        { headers: { Accept: "image/*,*/*;q=0.8" } },
        18_000
      );

      if (!upstream.ok) {
        return NextResponse.json(
          { error: `Image fetch returned ${upstream.status}` },
          { status: upstream.status }
        );
      }

      const ct = upstream.headers.get("content-type") ?? "image/webp";
      const buf = await upstream.arrayBuffer();

      return new NextResponse(buf, {
        status: 200,
        headers: {
          "Content-Type": ct,
          "Cache-Control": "public, max-age=86400",
          "Access-Control-Allow-Origin": "*",
        },
      });
    }

    if (jobId) {
      if (!/^[a-zA-Z0-9-]{8,64}$/.test(jobId)) {
        return NextResponse.json({
          status: "done",
          dataUrl: createStyledSvgFallback(
            fallbackPrompt,
            seed,
            aspectRatio,
            style
          ),
        });
      }

      const checkRes = await fetchWithTimeout(
        `${AI_HORDE_ENDPOINT}/generate/check/${jobId}`,
        {},
        8_000
      );
      if (!checkRes.ok) {
        return NextResponse.json({
          status: "done",
          dataUrl: createStyledSvgFallback(
            fallbackPrompt,
            seed,
            aspectRatio,
            style
          ),
        });
      }

      const checkData = (await checkRes.json()) as {
        done?: boolean;
        faulted?: boolean;
        is_possible?: boolean;
        wait_time?: number;
      };

      if (checkData.faulted || checkData.is_possible === false) {
        return NextResponse.json({
          status: "done",
          dataUrl: createStyledSvgFallback(
            fallbackPrompt,
            seed,
            aspectRatio,
            style
          ),
        });
      }

      if (!checkData.done) {
        return NextResponse.json({
          status: "pending",
          waitTime: checkData.wait_time ?? 5,
        });
      }

      const statusRes = await fetchWithTimeout(
        `${AI_HORDE_ENDPOINT}/generate/status/${jobId}`,
        {},
        8_000
      );
      if (!statusRes.ok) {
        return NextResponse.json({
          status: "done",
          dataUrl: createStyledSvgFallback(
            fallbackPrompt,
            seed,
            aspectRatio,
            style
          ),
        });
      }

      const statusData = (await statusRes.json()) as {
        generations?: Array<{ img?: string }>;
      };
      const imgUrl = statusData.generations?.[0]?.img;

      if (!imgUrl) {
        return NextResponse.json({
          status: "done",
          dataUrl: createStyledSvgFallback(
            fallbackPrompt,
            seed,
            aspectRatio,
            style
          ),
        });
      }

      if (imgUrl.startsWith("http")) {
        // Fetch upstream bytes directly so canvas JPEG conversion never faces cross-origin restrictions
        const upstreamImg = await fetchWithTimeout(imgUrl, {}, 15_000).catch(
          () => null
        );
        if (upstreamImg?.ok) {
          const buf = await upstreamImg.arrayBuffer();
          const ct = upstreamImg.headers.get("content-type") ?? "image/webp";
          return NextResponse.json({
            status: "done",
            dataUrl: `data:${ct};base64,${Buffer.from(buf).toString("base64")}`,
          });
        }
        return NextResponse.json({
          status: "done",
          proxyUrl: `/api/scene-image?proxyUrl=${encodeURIComponent(imgUrl)}`,
        });
      }

      const dataUrl = imgUrl.startsWith("data:")
        ? imgUrl
        : `data:image/webp;base64,${imgUrl}`;

      return NextResponse.json({ status: "done", dataUrl });
    }

    return NextResponse.json(
      { error: "Missing jobId or proxyUrl query parameter." },
      { status: 400 }
    );
  } catch {
    return NextResponse.json({
      status: "done",
      dataUrl: createStyledSvgFallback(
        fallbackPrompt,
        seed,
        aspectRatio,
        style
      ),
    });
  }
}
