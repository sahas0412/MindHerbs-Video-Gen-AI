"use client";

import { useState } from "react";
import { Maximize2, RefreshCw, X } from "lucide-react";
import { IMAGE_STYLES, type AspectRatio, type ImageStyle } from "@/lib/types";
import { GeminiSparkle } from "@/components/GeminiSparkle";

interface ImageShowcaseProps {
  title: string;
  style: ImageStyle;
  aspectRatio: AspectRatio;
  imageUrl?: string;
  status: "loading" | "loaded" | "error";
  onImageLoad: () => void;
  onImageError: () => void;
  onRetry: () => void;
}

export function ImageShowcase({
  title,
  style,
  aspectRatio,
  imageUrl,
  status,
  onImageLoad,
  onImageError,
  onRetry,
}: ImageShowcaseProps) {
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const isVertical = aspectRatio === "9:16";
  const styleMeta = IMAGE_STYLES[style];

  return (
    <>
      <div className="mx-auto w-full max-w-4xl">
        {/* Title & Style Badge Header */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="flex min-w-0 items-center gap-2.5">
            <GeminiSparkle className="h-4 w-4 shrink-0" animate={status === "loading"} />
            <h2 className="font-display truncate text-base font-semibold tracking-tight text-white sm:text-lg">
              {title}
            </h2>
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-[#12131c]/75 px-3 py-1 text-xs font-medium text-[#C4C7C5] backdrop-blur-md">
            <span className="h-1.5 w-1.5 rounded-full bg-gradient-to-r from-[#4285F4] via-[#9B72CB] to-[#10B981]" />
            <span>{styleMeta.badge}</span>
          </span>
        </div>

        {/* Dynamic 16:9 or 9:16 Image Frame */}
        <div
          className={`group relative overflow-hidden rounded-2xl border border-white/15 bg-[#14151e]/85 shadow-[0_24px_70px_-20px_rgba(0,0,0,0.88)] backdrop-blur-xl ${
            isVertical
              ? "mx-auto aspect-[9/16] max-h-[640px] w-full max-w-[360px]"
              : "aspect-video w-full"
          }`}
        >
          {imageUrl && (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={imageUrl}
              alt={title}
              onLoad={onImageLoad}
              onError={onImageError}
              className={`h-full w-full object-cover transition-opacity duration-300 ${
                status === "loaded" ? "opacity-100" : "opacity-0"
              }`}
            />
          )}

          {status === "loading" && (
            <div className="ai-shimmer absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-[#14151e]/95 px-4 text-center">
              <GeminiSparkle className="h-7 w-7 animate-spin" />
              <div className="space-y-1">
                <p className="text-xs font-medium tracking-wide text-[#E3E3E3] sm:text-sm">
                  Rendering Ultra 4K {styleMeta.label}...
                </p>
                <p className="text-[11px] text-[#9AA0A6]">
                  Enforcing micro-detail accuracy &amp; razor-sharp textures
                </p>
              </div>
            </div>
          )}

          {status === "error" && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-[#14151e]/95 px-4 text-center">
              <p className="text-sm text-[#C4C7C5]">
                Unable to finalize image frame.
              </p>
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-[#282A2C] px-4 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#343639]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry Image
              </button>
            </div>
          )}

          {/* Top-left Style Tag */}
          <div className="pointer-events-none absolute left-4 top-4 z-30">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-[#0b0c13]/75 px-3 py-1 text-xs font-medium text-[#E3E3E3] backdrop-blur-md">
              <span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" />
              {styleMeta.label} · {aspectRatio === "9:16" ? "2160×3840 4K" : "3840×2160 4K"}
            </span>
          </div>

          {/* Expand Lightbox Button */}
          {status === "loaded" && imageUrl && (
            <button
              type="button"
              onClick={() => setLightboxOpen(true)}
              aria-label="Inspect full size image"
              className="absolute right-4 top-4 z-30 flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-[#0b0c13]/75 text-[#E3E3E3] opacity-90 backdrop-blur-md transition-all hover:scale-105 hover:bg-[#1E1F20] hover:text-white sm:opacity-0 sm:group-hover:opacity-100"
            >
              <Maximize2 className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Fullscreen Lightbox Inspection Modal */}
      {lightboxOpen && imageUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={title}
          onClick={() => setLightboxOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 backdrop-blur-md"
        >
          <button
            type="button"
            onClick={() => setLightboxOpen(false)}
            aria-label="Close fullscreen preview"
            className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-[#1E1F20] text-white transition-colors hover:bg-[#282A2C]"
          >
            <X className="h-5 w-5" />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageUrl}
            alt={title}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90dvh] max-w-[94vw] rounded-2xl border border-white/15 object-contain shadow-2xl"
          />
        </div>
      )}
    </>
  );
}
