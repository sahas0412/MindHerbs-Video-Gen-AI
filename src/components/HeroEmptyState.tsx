"use client";

import { STARTER_PROMPTS, type StarterPrompt } from "@/lib/types";
import { GeminiSparkle } from "@/components/GeminiSparkle";
import { ArrowUpRight } from "lucide-react";

interface HeroEmptyStateProps {
  onSelectStarter: (starter: StarterPrompt) => void;
}

export function HeroEmptyState({ onSelectStarter }: HeroEmptyStateProps) {
  return (
    <section className="animate-fade-slide-up mx-auto flex w-full max-w-3xl flex-col items-center justify-center px-4 text-center">
      <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#1E1F20] px-3.5 py-1.5 text-xs font-medium text-[#C4C7C5]">
        <GeminiSparkle className="h-3.5 w-3.5" />
        <span>Studio Ghibli Edition · 16:9 &amp; 9:16 · Voiceover &amp; Subtitles</span>
      </div>

      <h1 className="font-display text-3xl font-semibold tracking-tight text-[#E3E3E3] sm:text-5xl sm:leading-[1.12]">
        Create{" "}
        <span className="gemini-gradient-text font-semibold">
          Ghibli animations
        </span>{" "}
        in seconds
      </h1>

      <p className="mt-4 max-w-xl text-sm leading-relaxed text-[#9AA0A6] sm:text-base">
        Describe any scene or story below, pick 16:9 widescreen or 9:16 Reels
        format, and MindHerbs creates one high-detail Studio Ghibli animated
        video or crisp illustration — with optional narration and subtitles.
      </p>

      <div className="mt-8 flex flex-wrap items-center justify-center gap-2.5">
        {STARTER_PROMPTS.map((starter) => (
          <button
            key={starter.label}
            type="button"
            onClick={() => onSelectStarter(starter)}
            className="group inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#1E1F20] px-4 py-2 text-left text-xs font-medium text-[#E3E3E3] transition-all duration-200 hover:border-white/20 hover:bg-[#282A2C] active:scale-[0.98] sm:text-[13px]"
          >
            <GeminiSparkle className="h-3.5 w-3.5 shrink-0 opacity-80 transition-opacity group-hover:opacity-100" />
            <span>{starter.label}</span>
            <ArrowUpRight className="h-3.5 w-3.5 text-[#9AA0A6] transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[#E3E3E3]" />
          </button>
        ))}
      </div>
    </section>
  );
}
