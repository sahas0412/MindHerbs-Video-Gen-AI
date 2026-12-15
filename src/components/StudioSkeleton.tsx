"use client";

import { GeminiSparkle } from "@/components/GeminiSparkle";
import { IMAGE_STYLES, type AspectRatio, type ImageStyle } from "@/lib/types";

interface StudioSkeletonProps {
  prompt: string;
  style: ImageStyle;
  aspectRatio: AspectRatio;
}

export function StudioSkeleton({
  prompt,
  style,
  aspectRatio,
}: StudioSkeletonProps) {
  const isVertical = aspectRatio === "9:16";
  const styleMeta = IMAGE_STYLES[style];

  return (
    <div className="animate-fade-slide-up mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
      {/* Prompt & Style Pill Header */}
      <div className="mx-auto mb-6 flex max-w-4xl flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/15 bg-[#14151e]/80 px-4 py-3 backdrop-blur-xl">
        <div className="flex min-w-0 items-center gap-2.5">
          <GeminiSparkle className="h-4 w-4 shrink-0" animate />
          <p className="truncate text-sm text-[#E3E3E3]">{prompt}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="rounded-full border border-white/10 bg-[#131314] px-2.5 py-1 text-xs text-[#C4C7C5]">
            {aspectRatio}
          </span>
          <span className="rounded-full border border-white/10 bg-[#131314] px-3 py-1 text-xs text-[#C4C7C5]">
            {styleMeta.label}
          </span>
        </div>
      </div>

      {/* Aspect-Aware Image Shimmer Frame */}
      <div
        className={`ai-shimmer mx-auto flex flex-col items-center justify-center gap-3 overflow-hidden rounded-2xl border border-white/15 px-6 text-center backdrop-blur-xl ${
          isVertical
            ? "aspect-[9/16] max-h-[640px] w-full max-w-[360px]"
            : "aspect-video w-full max-w-4xl"
        }`}
      >
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-[#131314]/80 shadow-lg">
          <GeminiSparkle className="h-6 w-6 animate-spin" />
        </div>
        <div className="space-y-1">
          <p className="font-display text-base font-medium text-[#E3E3E3]">
            Crafting your {styleMeta.label} prompt...
          </p>
          <p className="text-xs text-[#9AA0A6]">
            Enhancing prompt accuracy, micro-textures, and Ultra 4K JPG clarity
          </p>
        </div>
      </div>
    </div>
  );
}
