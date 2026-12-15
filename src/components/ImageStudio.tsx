"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Camera,
  Check,
  Download,
  Lock,
  Palette,
  Plus,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import {
  IMAGE_STYLES,
  IMAGE_STYLE_LIST,
  type AspectRatio,
  type GeneratedImagePlan,
  type ImageStyle,
  type StarterPrompt,
} from "@/lib/types";
import {
  buildPollinationsImageUrl,
  createRandomSeed,
} from "@/lib/pollinations";
import { downloadImageAsJpeg } from "@/lib/imageUtils";
import { CosmicBackground } from "@/components/CosmicBackground";
import { Header } from "@/components/Header";
import { HeroEmptyState } from "@/components/HeroEmptyState";
import { PromptBar } from "@/components/PromptBar";
import { StudioSkeleton } from "@/components/StudioSkeleton";
import { ImageShowcase } from "@/components/ImageShowcase";
import { Footer } from "@/components/Footer";

type ImageLoadState = "loading" | "loaded" | "error";

async function resolveGeneratedImage(
  plan: GeneratedImagePlan,
  signal: AbortSignal
): Promise<{ url: string; provider?: string }> {
  const startRes = await fetch("/api/scene-image", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      fallbackUrl: plan.fallbackUrl,
      prompt: plan.imagePrompt,
      subjectAnchor: plan.subjectAnchor,
      style: plan.style,
      seed: plan.seed,
      aspectRatio: plan.aspectRatio,
    }),
    signal,
  });

  const startData = (await startRes.json()) as {
    status?: "done" | "pending";
    provider?: string;
    dataUrl?: string;
    jobId?: string;
  };

  if (startData.status === "done" && startData.dataUrl) {
    return { url: startData.dataUrl, provider: startData.provider };
  }

  if (startData.status === "pending" && startData.jobId) {
    const jobId = startData.jobId;
    for (let attempt = 0; attempt < 24; attempt++) {
      if (signal.aborted) {
        throw new DOMException("Cancelled", "AbortError");
      }

      await new Promise((resolve) => setTimeout(resolve, 2000));
      if (signal.aborted) {
        throw new DOMException("Cancelled", "AbortError");
      }

      const pollRes = await fetch(
        `/api/scene-image?jobId=${encodeURIComponent(jobId)}&aspectRatio=${plan.aspectRatio}&style=${plan.style}&seed=${plan.seed}&prompt=${encodeURIComponent(plan.imagePrompt.slice(0, 80))}`,
        { signal }
      );
      if (!pollRes.ok) continue;

      const pollData = (await pollRes.json()) as {
        status?: "done" | "pending";
        proxyUrl?: string;
        dataUrl?: string;
      };

      if (pollData.status === "done") {
        if (pollData.dataUrl) {
          return { url: pollData.dataUrl, provider: startData.provider };
        }
        if (pollData.proxyUrl) {
          const imgRes = await fetch(pollData.proxyUrl, { signal });
          if (imgRes.ok) {
            const blob = await imgRes.blob();
            return {
              url: URL.createObjectURL(blob),
              provider: startData.provider,
            };
          }
        }
      }
    }
  }

  const fallbackRes = await fetch(
    `/api/scene-image?fallback=1&aspectRatio=${plan.aspectRatio}&style=${plan.style}&seed=${plan.seed}&prompt=${encodeURIComponent(plan.imagePrompt.slice(0, 80))}`,
    { signal }
  );
  const fallbackData = (await fallbackRes.json()) as { dataUrl?: string };
  if (fallbackData.dataUrl) {
    return { url: fallbackData.dataUrl, provider: "mindherbs-fallback" };
  }

  throw new Error("Image unavailable");
}

function RefinerStyleIcon({ styleId }: { styleId: ImageStyle }) {
  if (styleId === "realistic") {
    return <Camera className="h-3.5 w-3.5 text-[#4285F4]" />;
  }
  if (styleId === "ghibli") {
    return <Sparkles className="h-3.5 w-3.5 text-[#10B981]" />;
  }
  return <Palette className="h-3.5 w-3.5 text-[#9B72CB]" />;
}

export function ImageStudio() {
  const [prompt, setPrompt] = useState("");
  const [style, setStyle] = useState<ImageStyle>("realistic");
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>("16:9");

  const [isPlanning, setIsPlanning] = useState(false);
  const [validationAlert, setValidationAlert] = useState<string | null>(null);

  const [plan, setPlan] = useState<GeneratedImagePlan | null>(null);
  const [imageState, setImageState] = useState<ImageLoadState>("loading");
  const [isDownloading, setIsDownloading] = useState(false);
  const [anchorSyncFlash, setAnchorSyncFlash] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const createdBlobUrlsRef = useRef<Set<string>>(new Set());

  const revokeAllBlobs = useCallback(() => {
    createdBlobUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    createdBlobUrlsRef.current.clear();
  }, []);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      revokeAllBlobs();
    };
  }, [revokeAllBlobs]);

  const executeImageRender = useCallback(
    async (targetPlan: GeneratedImagePlan) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setImageState("loading");

      try {
        const asset = await resolveGeneratedImage(targetPlan, controller.signal);
        if (controller.signal.aborted) {
          if (asset.url.startsWith("blob:")) {
            URL.revokeObjectURL(asset.url);
          }
          return;
        }
        if (asset.url.startsWith("blob:")) {
          createdBlobUrlsRef.current.add(asset.url);
        }

        setPlan((prev) =>
          prev
            ? {
                ...prev,
                resolvedImageUrl: asset.url,
                visualSource: asset.provider,
              }
            : prev
        );
        setImageState("loaded");
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setImageState("error");
      }
    },
    []
  );

  const handleResetToHome = useCallback(() => {
    abortRef.current?.abort();
    revokeAllBlobs();
    setPlan(null);
    setImageState("loading");
    setValidationAlert(null);
  }, [revokeAllBlobs]);

  const handleSelectStarter = useCallback((starter: StarterPrompt) => {
    setPrompt(starter.prompt);
    setStyle(starter.style);
    setAspectRatio(starter.aspectRatio);
    setValidationAlert(null);
  }, []);

  const handleGenerate = useCallback(async () => {
    const trimmed = prompt.trim();
    if (trimmed.length < 3) {
      setValidationAlert(
        "Please describe the image you want to create (at least 3 characters)."
      );
      return;
    }
    if (isPlanning) return;

    abortRef.current?.abort();
    revokeAllBlobs();
    setValidationAlert(null);
    setIsPlanning(true);

    try {
      const res = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: trimmed,
          style,
          aspectRatio,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setValidationAlert(
          typeof data?.error === "string"
            ? data.error
            : "Please enter a valid image prompt."
        );
        return;
      }

      const generated = data as GeneratedImagePlan;
      setPlan(generated);
      void executeImageRender(generated);
    } finally {
      setIsPlanning(false);
    }
  }, [prompt, style, aspectRatio, isPlanning, revokeAllBlobs, executeImageRender]);

  const handleRegenerate = useCallback(
    (overrideStyle?: ImageStyle) => {
      if (!plan) return;
      const targetStyle = overrideStyle ?? plan.style;
      const nextSeed = createRandomSeed();
      const cleanAnchor = plan.subjectAnchor.replace(/\s+/g, " ").trim();
      const suffix = IMAGE_STYLES[targetStyle].promptSuffix;

      // Strip any previous style suffix before applying current/new style cleanly
      let basePrompt = plan.imagePrompt.trim();
      for (const s of IMAGE_STYLE_LIST) {
        if (basePrompt.includes(s.promptSuffix)) {
          basePrompt = basePrompt.replace(s.promptSuffix, "").trim().replace(/,\s*$/, "");
        }
      }

      const assembledPrompt = (
        basePrompt.toLowerCase().includes(cleanAnchor.slice(0, 20).toLowerCase())
          ? `${basePrompt}, ${suffix}`
          : `${cleanAnchor}, ${basePrompt}, ${suffix}`
      ).slice(0, 780);

      const nextPlan: GeneratedImagePlan = {
        ...plan,
        style: targetStyle,
        seed: nextSeed,
        imagePrompt: assembledPrompt,
        fallbackUrl: buildPollinationsImageUrl(
          assembledPrompt,
          nextSeed,
          plan.aspectRatio
        ),
        resolvedImageUrl: undefined,
      };

      setStyle(targetStyle);
      setPlan(nextPlan);
      void executeImageRender(nextPlan);
    },
    [plan, executeImageRender]
  );

  const handleSyncAnchor = useCallback(() => {
    if (!plan) return;
    const cleanAnchor = plan.subjectAnchor.replace(/\s+/g, " ").trim();
    const commaIdx = plan.imagePrompt.indexOf(",");
    const tail =
      commaIdx !== -1
        ? plan.imagePrompt.slice(commaIdx + 1).trim()
        : IMAGE_STYLES[plan.style].promptSuffix;
    const nextPrompt = `${cleanAnchor}, ${tail}`.slice(0, 780);

    setPlan((prev) =>
      prev
        ? {
            ...prev,
            imagePrompt: nextPrompt,
            fallbackUrl: buildPollinationsImageUrl(
              nextPrompt,
              prev.seed,
              prev.aspectRatio
            ),
          }
        : prev
    );
    setAnchorSyncFlash(true);
    setTimeout(() => setAnchorSyncFlash(false), 1800);
  }, [plan]);

  const handleDownloadJpg = useCallback(async () => {
    if (!plan?.resolvedImageUrl || isDownloading) return;
    setIsDownloading(true);
    try {
      await downloadImageAsJpeg(
        plan.resolvedImageUrl,
        `${plan.title}-${plan.style}-${plan.seed}`,
        plan.aspectRatio
      );
    } catch {
      setValidationAlert("Unable to encode Ultra 4K JPG download in this browser.");
    } finally {
      setIsDownloading(false);
    }
  }, [plan, isDownloading]);

  const isStudioView = Boolean(plan) && !isPlanning;

  return (
    <div className="relative flex min-h-dvh w-full max-w-full flex-col overflow-x-clip text-[#E3E3E3]">
      <CosmicBackground />

      <Header
        style={plan?.style ?? style}
        aspectRatio={plan?.aspectRatio ?? aspectRatio}
        isStudioView={isStudioView}
        onResetHome={plan ? handleResetToHome : undefined}
      />

      <main className="relative z-10 flex w-full min-w-0 flex-1 flex-col">
        {validationAlert && (
          <div className="mx-auto mt-4 w-full max-w-3xl px-4">
            <div
              role="alert"
              className="flex items-start justify-between gap-3 rounded-2xl border border-white/15 bg-[#14151e]/85 px-4 py-3 text-xs text-[#E3E3E3] backdrop-blur-xl sm:text-sm"
            >
              <div className="flex min-w-0 items-start gap-2.5">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#4285F4]" />
                <span className="break-words">{validationAlert}</span>
              </div>
              <button
                type="button"
                onClick={() => setValidationAlert(null)}
                aria-label="Dismiss notice"
                className="shrink-0 rounded-full p-1 text-[#9AA0A6] transition-colors hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {!plan && !isPlanning && (
          <div className="flex w-full min-w-0 flex-1 flex-col items-center justify-center px-3 py-5 sm:px-6 sm:py-10">
            <HeroEmptyState onSelectStarter={handleSelectStarter}>
              <PromptBar
                prompt={prompt}
                onPromptChange={setPrompt}
                style={style}
                onStyleChange={setStyle}
                aspectRatio={aspectRatio}
                onAspectRatioChange={setAspectRatio}
                onSubmit={handleGenerate}
                isGenerating={isPlanning}
              />
            </HeroEmptyState>
          </div>
        )}

        {isPlanning && (
          <StudioSkeleton
            prompt={prompt}
            style={style}
            aspectRatio={aspectRatio}
          />
        )}

        {isStudioView && plan && (
          <div className="animate-fade-slide-up mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
            <ImageShowcase
              title={plan.title}
              style={plan.style}
              aspectRatio={plan.aspectRatio}
              imageUrl={plan.resolvedImageUrl}
              status={imageState}
              onImageLoad={() => setImageState("loaded")}
              onImageError={() => setImageState("error")}
              onRetry={() => handleRegenerate()}
            />

            {/* Action Bar */}
            <div className="mx-auto mt-5 flex max-w-4xl flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                disabled={imageState !== "loaded" || isDownloading}
                onClick={handleDownloadJpg}
                className="inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-[#4285F4] via-[#9B72CB] to-[#10B981] px-6 py-2.5 text-xs font-semibold text-white shadow-lg shadow-[#4285F4]/25 transition-all hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-55 sm:text-sm"
              >
                <Download className="h-4 w-4" />
                <span>
                  {isDownloading ? "Encoding 4K JPG..." : "Download 4K JPG"}
                </span>
              </button>

              <button
                type="button"
                disabled={imageState === "loading"}
                onClick={() => handleRegenerate()}
                className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-[#14151e]/80 px-5 py-2.5 text-xs font-medium text-[#E3E3E3] backdrop-blur-xl transition-colors hover:border-white/25 hover:bg-[#232533] active:scale-[0.98] disabled:opacity-50 sm:text-sm"
              >
                <RefreshCw
                  className={`h-4 w-4 text-[#9B72CB] ${
                    imageState === "loading" ? "animate-spin" : ""
                  }`}
                />
                <span>Regenerate</span>
              </button>

              <button
                type="button"
                onClick={handleResetToHome}
                className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-[#14151e]/80 px-5 py-2.5 text-xs font-medium text-[#C4C7C5] backdrop-blur-xl transition-colors hover:border-white/25 hover:bg-[#232533] hover:text-white active:scale-[0.98] sm:text-sm"
              >
                <Plus className="h-4 w-4" />
                <span>New Image</span>
              </button>
            </div>

            {/* Subject Lock & Prompt Fine-Tuner Card */}
            <section
              aria-label="Prompt Refiner and Style Controls"
              className="mx-auto mt-8 w-full max-w-4xl space-y-4"
            >
              {/* Subject Lock Row */}
              <div className="rounded-2xl border border-white/15 bg-[#14151e]/80 p-3.5 backdrop-blur-xl sm:px-4">
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-[#10B981]/35 bg-[#0b0c13]/75 px-2.5 py-1 text-[11px] font-medium text-[#10B981]">
                      <Lock className="h-3 w-3" />
                      Subject Lock
                    </span>
                    <span className="rounded-full border border-white/10 bg-[#0b0c13]/75 px-2 py-0.5 text-[10px] text-[#9AA0A6]">
                      Seed #{plan.seed}
                    </span>
                  </div>

                  <div className="flex flex-1 items-center gap-2">
                    <input
                      type="text"
                      value={plan.subjectAnchor}
                      onChange={(e) =>
                        setPlan((prev) =>
                          prev
                            ? { ...prev, subjectAnchor: e.target.value }
                            : prev
                        )
                      }
                      aria-label="Visual subject lock description"
                      className="w-full min-w-0 rounded-xl border border-white/10 bg-[#0b0c13]/80 px-3 py-1.5 text-xs text-[#E3E3E3] placeholder-[#9AA0A6] focus:border-[#4285F4]/60 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleSyncAnchor}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/12 bg-[#232533] px-3 py-1.5 text-xs font-medium text-[#E3E3E3] transition-colors hover:border-white/25 hover:bg-[#2c2f40]"
                    >
                      {anchorSyncFlash ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#10B981]" />
                          <span>Synced</span>
                        </>
                      ) : (
                        <span>Apply &amp; Sync</span>
                      )}
                    </button>
                  </div>
                </div>
              </div>

              {/* Prompt & Quick Style Switch Card */}
              <div className="rounded-2xl border border-white/15 bg-[#14151e]/80 p-4 backdrop-blur-xl">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-[#9AA0A6]">
                    Detailed Image Prompt &amp; Style Switcher
                  </span>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {IMAGE_STYLE_LIST.map((item) => {
                      const active = plan.style === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          disabled={imageState === "loading"}
                          onClick={() => handleRegenerate(item.id)}
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50 ${
                            active
                              ? "border-[#9B72CB]/60 bg-[#282A2C] text-white"
                              : "border-white/10 bg-[#0b0c13]/75 text-[#9AA0A6] hover:text-white"
                          }`}
                        >
                          <RefinerStyleIcon styleId={item.id} />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <textarea
                  rows={3}
                  value={plan.imagePrompt}
                  onChange={(e) =>
                    setPlan((prev) =>
                      prev ? { ...prev, imagePrompt: e.target.value } : prev
                    )
                  }
                  aria-label="Detailed generation prompt"
                  className="w-full resize-none rounded-xl border border-white/10 bg-[#0b0c13]/80 px-3.5 py-2.5 text-xs leading-relaxed text-[#E3E3E3] focus:border-[#9B72CB]/60 focus:outline-none sm:text-[13px]"
                />
              </div>
            </section>
          </div>
        )}
      </main>

      <Footer />
    </div>
  );
}
