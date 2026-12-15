"use client";

import type { ReactNode } from "react";
import {
  IMAGE_STYLES,
  STARTER_PROMPTS,
  type StarterPrompt,
} from "@/lib/types";
import { GeminiSparkle } from "@/components/GeminiSparkle";
import { ArrowUpRight } from "lucide-react";

interface HeroEmptyStateProps {
  onSelectStarter: (starter: StarterPrompt) => void;
  children?: ReactNode;
}

export function HeroEmptyState({
  onSelectStarter,
  children,
}: HeroEmptyStateProps) {
  return (
    <section className="animate-fade-slide-up mx-auto flex w-full min-w-0 max-w-3xl flex-col items-center justify-center gap-4 text-center sm:gap-6">
      <div className="flex w-full min-w-0 flex-col items-center px-1">
        <div className="mb-3 inline-flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-full border border-white/15 bg-[#12131c]/70 px-3 py-1 text-[11px] font-medium text-[#D0D4DB] backdrop-blur-md sm:mb-4 sm:gap-2 sm:px-3.5 sm:py-1.5 sm:text-xs">
          <GeminiSparkle className="h-3.5 w-3.5 shrink-0" />
          <span>
            Ultra 4K · Realistic · Studio Ghibli · Illustration
            <span className="hidden sm:inline"> · 4K JPG Export</span>
          </span>
        </div>

        <h1 className="font-display max-w-full break-words text-[26px] leading-[1.15] font-semibold tracking-tight text-white drop-shadow-[0_2px_18px_rgba(0,0,0,0.85)] sm:text-5xl sm:leading-[1.12]">
          Create{" "}
          <span className="gemini-gradient-text font-semibold">
            stunning AI images
          </span>{" "}
          in seconds
        </h1>

        <p className="mt-2.5 max-w-xl text-xs leading-relaxed text-[#C4C7C5] drop-shadow-[0_1px_12px_rgba(0,0,0,0.85)] sm:mt-3.5 sm:text-sm">
          Describe any photograph, Studio Ghibli artwork, or modern illustration
          below — engineered for micro-detail accuracy and true Ultra 4K JPG
          downloads.
        </p>
      </div>

      {/* Centered Type Bar (all 4 sides) */}
      {children && <div className="w-full min-w-0">{children}</div>}

      <div className="flex w-full min-w-0 flex-wrap items-center justify-center gap-2 sm:gap-2.5">
        {STARTER_PROMPTS.map((starter) => (
          <button
            key={starter.label}
            type="button"
            onClick={() => onSelectStarter(starter)}
            className="group inline-flex max-w-full items-center gap-1.5 rounded-full border border-white/15 bg-[#12131c]/70 px-3 py-1.5 text-left text-[11px] font-medium text-[#E3E3E3] backdrop-blur-md transition-all duration-200 hover:border-white/25 hover:bg-[#232533]/85 active:scale-[0.98] sm:gap-2 sm:px-4 sm:py-2 sm:text-[13px]"
          >
            <GeminiSparkle className="h-3.5 w-3.5 shrink-0 opacity-85 transition-opacity group-hover:opacity-100" />
            <span className="truncate">{starter.label}</span>
            <span className="hidden rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] text-[#C4C7C5] sm:inline">
              {IMAGE_STYLES[starter.style].shortLabel}
            </span>
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[#9AA0A6] transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-white" />
          </button>
        ))}
      </div>
    </section>
  );
}
