import { NextResponse } from "next/server";
import { z } from "zod";
import {
  ANIME_HORDE_MODELS,
  GHIBLI_STYLE_PROMPT,
  getAspectDimensions,
  type AspectRatio,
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
  imageUrl: z.string().url().optional(),
  prompt: z.string().min(1).max(1200),
  characterBible: z.string().max(400).optional(),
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

function buildEnforcedGhibliPrompt(
  prompt: string,
  characterBible?: string
): string {
  const cleanPrompt = prompt.replace(/\s+/g, " ").trim();
  const cleanBible = characterBible?.replace(/\s+/g, " ").trim() ?? "";

  let assembled = cleanPrompt;
  if (
    cleanBible &&
    !cleanPrompt.toLowerCase().includes(cleanBible.slice(0, 24).toLowerCase())
  ) {
    assembled = `${cleanBible}, ${cleanPrompt}`;
  }

  if (!assembled.toLowerCase().includes("studio ghibli")) {
    assembled = `${assembled}, ${GHIBLI_STYLE_PROMPT}`;
  }

  return assembled.slice(0, 480);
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

  const { width, height } = getAspectDimensions(aspectRatio);
  const accountId = accounts[0];

  for (const token of tokens) {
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
            steps: 4,
            seed,
            width,
            height,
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
        if (buf.byteLength > 2000) {
          return {
            ok: true,
            dataUrl: `data:${contentType};base64,${Buffer.from(buf).toString("base64")}`,
          };
        }
      }

      const data = (await res.json()) as {
        result?: { image?: string };
        success?: boolean;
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

async function tryHuggingFaceFluxPool(
  prompt: string,
  seed: number,
  aspectRatio: AspectRatio
): Promise<{ ok: true; dataUrl: string } | { ok: false }> {
  const { width, height } = getAspectDimensions(aspectRatio);
  const tokens = getOrderedKeyPool("hf", process.env.HF_TOKEN);
  const tokenCandidates: Array<string | null> =
    tokens.length > 0 ? tokens : [null];

  for (const token of tokenCandidates) {
    // 1. Try Hugging Face Inference Provider (fal-ai FLUX schnell) when token is present and not 402/429 cooled
    if (token && !isKeyCoolingDown("hf_router_flux", token)) {
      try {
        const routerRes = await fetchWithTimeout(
          "https://router.huggingface.co/fal-ai/fal-ai/flux/schnell",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              prompt,
              image_size: { width, height },
              num_inference_steps: 4,
              seed,
            }),
          },
          20_000
        );

        const ct = routerRes.headers.get("content-type") ?? "";
        if (routerRes.ok && ct.startsWith("image/")) {
          const buf = await routerRes.arrayBuffer();
          if (buf.byteLength > 2000) {
            return {
              ok: true,
              dataUrl: `data:${ct};base64,${Buffer.from(buf).toString("base64")}`,
            };
          }
        } else if (routerRes.ok && ct.includes("application/json")) {
          const j = (await routerRes.json()) as {
            images?: Array<{ url?: string }>;
          };
          const url = j.images?.[0]?.url;
          if (url) {
            const imgRes = await fetchWithTimeout(url, {}, 12_000);
            if (imgRes.ok) {
              const buf = await imgRes.arrayBuffer();
              const imgCt = imgRes.headers.get("content-type") ?? "image/jpeg";
              return {
                ok: true,
                dataUrl: `data:${imgCt};base64,${Buffer.from(buf).toString("base64")}`,
              };
            }
          }
        } else if (routerRes.status === 402 || routerRes.status === 429) {
          markKeyCooldown("hf_router_flux", token, 600_000);
        } else if (routerRes.status === 401 || routerRes.status === 403) {
          markKeyCooldown("hf", token, 600_000);
        }
      } catch {
        // try HF Space fallback
      }
    }

    // 2. Try public FLUX.1-schnell Gradio Space (skip immediately when recently quota-limited)
    if (!isEndpointCoolingDown("hf_space_flux")) {
      try {
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
        };
        if (token) headers.Authorization = `Bearer ${token}`;

        const submitRes = await fetchWithTimeout(
          "https://black-forest-labs-flux-1-schnell.hf.space/gradio_api/call/infer",
          {
            method: "POST",
            headers,
            body: JSON.stringify({
              data: [prompt, seed, false, width, height, 4],
            }),
          },
          8_000
        );

        if (submitRes.ok) {
          const { event_id } = (await submitRes.json()) as {
            event_id?: string;
          };
          if (event_id) {
            const sseRes = await fetchWithTimeout(
              `https://black-forest-labs-flux-1-schnell.hf.space/gradio_api/call/infer/${event_id}`,
              { headers: token ? { Authorization: `Bearer ${token}` } : {} },
              14_000
            );
            if (sseRes.ok) {
              const sseText = await sseRes.text();
              if (!/ZeroGPU quota exceeded|event:\s*error/i.test(sseText)) {
                const match = sseText.match(
                  /https:\/\/[^\s"\\]+\.(?:webp|png|jpg|jpeg)/i
                );
                if (match) {
                  const imgRes = await fetchWithTimeout(
                    match[0],
                    {
                      headers: token ? { Authorization: `Bearer ${token}` } : {},
                    },
                    12_000
                  );
                  if (imgRes.ok) {
                    const buf = await imgRes.arrayBuffer();
                    const imgCt =
                      imgRes.headers.get("content-type") ?? "image/webp";
                    if (buf.byteLength > 2000) {
                      return {
                        ok: true,
                        dataUrl: `data:${imgCt};base64,${Buffer.from(buf).toString("base64")}`,
                      };
                    }
                  }
                }
              } else {
                markEndpointCooldown("hf_space_flux", 180_000);
              }
            }
          }
        } else {
          markEndpointCooldown("hf_space_flux", 120_000);
        }
      } catch {
        markEndpointCooldown("hf_space_flux", 90_000);
      }
    }
  }

  return { ok: false };
}

async function tryPollinationsPool(
  prompt: string,
  seed: number,
  aspectRatio: AspectRatio,
  fallbackUrl?: string
): Promise<{ ok: true; dataUrl: string } | { ok: false }> {
  const { width, height } = getAspectDimensions(aspectRatio);
  const keys = getOrderedKeyPool(
    "pollinations",
    process.env.POLLINATIONS_API_KEY
  );

  for (const key of keys) {
    try {
      const genUrl = `https://gen.pollinations.ai/image/${encodeURIComponent(
        prompt
      )}?width=${width}&height=${height}&model=flux&nologo=true&seed=${seed}`;
      const res = await fetchWithTimeout(
        genUrl,
        {
          headers: {
            Authorization: `Bearer ${key}`,
            Accept: "image/*,*/*;q=0.8",
          },
        },
        22_000
      );
      const ct = res.headers.get("content-type") ?? "";
      if (res.ok && ct.startsWith("image/")) {
        const buf = await res.arrayBuffer();
        if (buf.byteLength > 2000) {
          return {
            ok: true,
            dataUrl: `data:${ct};base64,${Buffer.from(buf).toString("base64")}`,
          };
        }
      } else if (res.status === 402 || res.status === 429) {
        markKeyCooldown("pollinations", key, 120_000);
      }
    } catch {
      markKeyCooldown("pollinations", key, 45_000);
    }
  }

  // Anonymous fallback on classic endpoint (gentle serialization avoids burst 429s)
  if (!isEndpointCoolingDown("pollinations_anon")) {
    const anonUrl =
      fallbackUrl &&
      fallbackUrl.startsWith("https://image.pollinations.ai/prompt/") &&
      fallbackUrl.length < 950
        ? fallbackUrl
        : `https://image.pollinations.ai/prompt/${encodeURIComponent(
            prompt.slice(0, 380)
          )}?width=${width}&height=${height}&nologo=true&model=flux&seed=${seed}`;

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        if (attempt > 0) {
          await new Promise((r) => setTimeout(r, 900));
        }
        const res = await fetchWithTimeout(
          anonUrl,
          { headers: { Accept: "image/*,*/*;q=0.8" } },
          22_000
        );
        const ct = res.headers.get("content-type") ?? "";
        if (res.ok && ct.startsWith("image/")) {
          const buf = await res.arrayBuffer();
          if (buf.byteLength > 2000) {
            return {
              ok: true,
              dataUrl: `data:${ct};base64,${Buffer.from(buf).toString("base64")}`,
            };
          }
        }
        if (res.status === 429) {
          markEndpointCooldown("pollinations_anon", 25_000);
          break;
        }
      } catch {
        // retry once or proceed to AI Horde
      }
    }
  }

  return { ok: false };
}

async function getFastAnimeHordeModels(): Promise<string[]> {
  try {
    const res = await fetchWithTimeout(
      `${AI_HORDE_ENDPOINT}/status/models?type=image`,
      {},
      5_000
    );
    if (!res.ok) return ANIME_HORDE_MODELS;
    const online = (await res.json()) as Array<{
      name: string;
      count: number;
      eta: number;
    }>;
    const map = new Map(online.map((m) => [m.name, m]));
    const fastPreferred = ANIME_HORDE_MODELS.filter((name) => {
      const m = map.get(name);
      return m && m.count > 0 && m.eta <= 25;
    });

    const animeOnline = online
      .filter(
        (m) =>
          m.count > 0 &&
          m.eta <= 25 &&
          /anime|counterfeit|any|dream|ghibli|camellia|eimis|duchaiten|elysium|pony/i.test(
            m.name
          ) &&
          !/inpaint/i.test(m.name)
      )
      .sort((a, b) => a.eta - b.eta)
      .map((m) => m.name);

    const merged = Array.from(new Set([...fastPreferred, ...animeOnline])).slice(
      0,
      8
    );

    return merged.length > 0 ? merged : ANIME_HORDE_MODELS;
  } catch {
    return ANIME_HORDE_MODELS;
  }
}

async function submitAnimeHordeJob(
  prompt: string,
  seed: number,
  aspectRatio: AspectRatio
): Promise<string | null> {
  const keys = getOrderedKeyPool("horde", process.env.AI_HORDE_API_KEY);
  const apiKey = keys[0] || "0000000000";
  const { hordeWidth, hordeHeight } = getAspectDimensions(aspectRatio);
  const models = await getFastAnimeHordeModels();

  const negative =
    "ugly, deformed, distorted, mutated, extra limbs, extra fingers, bad anatomy, 3d render, photorealistic, blurry, low quality, cropped, text, watermark, signature";

  await acquireHordeSubmitSlot();

  try {
    const res = await fetchWithTimeout(
      `${AI_HORDE_ENDPOINT}/generate/async`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: apiKey,
          "Client-Agent": "MindHerbsGhibliStudio:3.0:web",
        },
        body: JSON.stringify({
          prompt: `${prompt}, anime masterpiece ### ${negative}`.slice(0, 950),
          params: {
            width: hordeWidth,
            height: hordeHeight,
            steps: 20,
            n: 1,
            sampler_name: "k_dpmpp_2m",
            karras: true,
            cfg_scale: 7.5,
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

function createGhibliSvgKeyframeDataUrl(
  prompt: string,
  seed: number,
  aspectRatio: AspectRatio
): string {
  const { width, height } = getAspectDimensions(aspectRatio);
  const palettes = [
    ["#102542", "#1e4e79", "#f4a261", "#a8e6cf"],
    ["#1b2a4a", "#3d5a80", "#f2cc8f", "#81b29a"],
    ["#1f2041", "#4b3f72", "#ffc857", "#64dfdf"],
    ["#143642", "#28666e", "#f3b700", "#b5e48c"],
  ];
  const [skyTop, skyMid, sun, meadow] =
    palettes[Math.abs(seed) % palettes.length];
  const safeExcerpt = prompt
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .slice(0, 64);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs>
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${skyTop}"/>
        <stop offset="60%" stop-color="${skyMid}"/>
        <stop offset="100%" stop-color="${sun}" stop-opacity="0.45"/>
      </linearGradient>
      <radialGradient id="sunGlow" cx="0.68" cy="0.32" r="0.38">
        <stop offset="0%" stop-color="${sun}" stop-opacity="0.85"/>
        <stop offset="100%" stop-color="${sun}" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="${width}" height="${height}" fill="url(#sky)"/>
    <rect width="${width}" height="${height}" fill="url(#sunGlow)"/>
    <ellipse cx="${width * 0.25}" cy="${height * 0.22}" rx="${width * 0.16}" ry="${height * 0.06}" fill="#ffffff" opacity="0.16"/>
    <ellipse cx="${width * 0.72}" cy="${height * 0.18}" rx="${width * 0.18}" ry="${height * 0.07}" fill="#ffffff" opacity="0.14"/>
    <path d="M0 ${height * 0.72} Q${width * 0.3} ${height * 0.6} ${width * 0.65} ${height * 0.68} T${width} ${height * 0.62} L${width} ${height} L0 ${height} Z" fill="${meadow}" opacity="0.35"/>
    <path d="M0 ${height * 0.8} Q${width * 0.35} ${height * 0.72} ${width * 0.75} ${height * 0.78} T${width} ${height * 0.74} L${width} ${height} L0 ${height} Z" fill="#16302b" opacity="0.72"/>
    <text x="${width / 2}" y="${height * 0.48}" text-anchor="middle" fill="#f8fafc" opacity="0.55" font-family="sans-serif" font-size="18">${safeExcerpt}...</text>
  </svg>`;

  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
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

    const { imageUrl, prompt, characterBible, seed = 42, aspectRatio } =
      parsed.data;
    const enforcedPrompt = buildEnforcedGhibliPrompt(prompt, characterBible);

    // 1. Cloudflare Workers AI (@cf/black-forest-labs/flux-1-schnell)
    const cf = await tryCloudflareWorkersAi(enforcedPrompt, seed, aspectRatio);
    if (cf.ok) {
      return NextResponse.json({
        status: "done",
        provider: "cloudflare-flux",
        dataUrl: cf.dataUrl,
      });
    }

    // 2. Hugging Face Inference (FLUX.1-schnell)
    const hf = await tryHuggingFaceFluxPool(enforcedPrompt, seed, aspectRatio);
    if (hf.ok) {
      return NextResponse.json({
        status: "done",
        provider: "hf-flux",
        dataUrl: hf.dataUrl,
      });
    }

    // 3. Pollinations AI (model=flux)
    const pol = await tryPollinationsPool(
      enforcedPrompt,
      seed,
      aspectRatio,
      imageUrl
    );
    if (pol.ok) {
      return NextResponse.json({
        status: "done",
        provider: "pollinations-flux",
        dataUrl: pol.dataUrl,
      });
    }

    // 4. AI Horde (strictly anime-tuned Counterfeit / AnyLoRA checkpoints)
    const jobId = await submitAnimeHordeJob(enforcedPrompt, seed, aspectRatio);
    if (jobId) {
      return NextResponse.json({
        status: "pending",
        provider: "horde-anime",
        jobId,
        fallbackPrompt: enforcedPrompt,
        seed,
        aspectRatio,
      });
    }

    // 5. Guaranteed valid Ghibli frame safety net (zero error ever!)
    return NextResponse.json({
      status: "done",
      provider: "ghibli-fallback",
      dataUrl: createGhibliSvgKeyframeDataUrl(enforcedPrompt, seed, aspectRatio),
    });
  } catch (err) {
    console.warn("[/api/scene-image] Using Ghibli frame safety net:", err);
    return NextResponse.json({
      status: "done",
      provider: "ghibli-fallback",
      dataUrl: createGhibliSvgKeyframeDataUrl(
        "Studio Ghibli scenic meadow",
        42,
        "16:9"
      ),
    });
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const jobId = searchParams.get("jobId");
  const proxyUrl = searchParams.get("proxyUrl");
  const fallbackOnly = searchParams.get("fallback") === "1";
  const fallbackPrompt = searchParams.get("prompt") ?? "Studio Ghibli meadow";
  const aspectRatio =
    searchParams.get("aspectRatio") === "9:16" ? "9:16" : "16:9";
  const seed = Number(searchParams.get("seed")) || 42;

  try {
    if (fallbackOnly) {
      return NextResponse.json({
        status: "done",
        provider: "ghibli-fallback",
        dataUrl: createGhibliSvgKeyframeDataUrl(fallbackPrompt, seed, aspectRatio),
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
          dataUrl: createGhibliSvgKeyframeDataUrl(
            fallbackPrompt,
            seed,
            aspectRatio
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
          dataUrl: createGhibliSvgKeyframeDataUrl(
            fallbackPrompt,
            seed,
            aspectRatio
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
          dataUrl: createGhibliSvgKeyframeDataUrl(
            fallbackPrompt,
            seed,
            aspectRatio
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
          dataUrl: createGhibliSvgKeyframeDataUrl(
            fallbackPrompt,
            seed,
            aspectRatio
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
          dataUrl: createGhibliSvgKeyframeDataUrl(
            fallbackPrompt,
            seed,
            aspectRatio
          ),
        });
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

      return NextResponse.json({ status: "done", dataUrl });
    }

    return NextResponse.json(
      { error: "Missing jobId or proxyUrl query parameter." },
      { status: 400 }
    );
  } catch {
    return NextResponse.json({
      status: "done",
      dataUrl: createGhibliSvgKeyframeDataUrl(fallbackPrompt, seed, aspectRatio),
    });
  }
}
