"use client";

import { GeminiSparkle } from "@/components/GeminiSparkle";
import { GHIBLI_STYLE_LABEL, type AspectRatio } from "@/lib/types";

interface StudioSkeletonProps {
  prompt: string;
  aspectRatio: AspectRatio;
}

export function StudioSkeleton({ prompt, aspectRatio }: StudioSkeletonProps) {
  const isVertical = aspectRatio === "9:16";

  return (
    <div className="animate-fade-slide-up mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
      {/* Prompt & Ghibli Edition Pill Header */}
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
            {GHIBLI_STYLE_LABEL}
          </span>
        </div>
      </div>

      {/* Aspect-Aware Cinema Shimmer Frame */}
      <div
        className={`ai-shimmer mx-auto flex flex-col items-center justify-center gap-3 overflow-hidden rounded-2xl border border-white/10 px-6 text-center ${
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
            Directing your Studio Ghibli creation...
          </p>
          <p className="text-xs text-[#9AA0A6]">
            Preparing accurate visual prompt, motion physics, and Studio Ghibli framing
          </p>
        </div>
      </div>

      {/* Single Focused Prompt Inspector Skeleton */}
      <div className="mx-auto mt-8 max-w-4xl overflow-hidden rounded-2xl border border-white/15 bg-[#14151e]/80 p-4 backdrop-blur-xl">
        <div className="flex flex-col gap-4 sm:flex-row">
          <div
            className={`ai-shimmer shrink-0 rounded-xl border border-white/5 ${
              isVertical ? "mx-auto aspect-[9/16] h-48" : "aspect-video w-full sm:w-64"
            }`}
          />
          <div className="flex flex-1 flex-col justify-between space-y-3">
            <div className="space-y-2">
              <div className="ai-shimmer h-3 w-28 rounded-full" />
              <div className="ai-shimmer h-16 w-full rounded-xl" />
            </div>
            <div className="flex justify-end gap-2">
              <div className="ai-shimmer h-8 w-24 rounded-full" />
              <div className="ai-shimmer h-8 w-28 rounded-full" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
