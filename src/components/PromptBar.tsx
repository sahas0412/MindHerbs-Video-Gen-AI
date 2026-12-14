"use client";

import { useEffect, useRef, type KeyboardEvent } from "react";
import {
  ArrowUp,
  Film,
  Image as ImageIcon,
  Loader2,
  RectangleHorizontal,
  RectangleVertical,
} from "lucide-react";
import type { AspectRatio, OutputMode } from "@/lib/types";
import { GeminiSparkle } from "@/components/GeminiSparkle";

interface PromptBarProps {
  prompt: string;
  onPromptChange: (value: string) => void;
  outputMode: OutputMode;
  onOutputModeChange: (mode: OutputMode) => void;
  aspectRatio: AspectRatio;
  onAspectRatioChange: (ratio: AspectRatio) => void;
  onSubmit: () => void;
  isGenerating: boolean;
}

export function PromptBar({
  prompt,
  onPromptChange,
  outputMode,
  onOutputModeChange,
  aspectRatio,
  onAspectRatioChange,
  onSubmit,
  isGenerating,
}: PromptBarProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 148)}px`;
  }, [prompt]);

  const canSubmit = prompt.trim().length >= 3 && !isGenerating;

  const handleTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (canSubmit) {
        onSubmit();
      }
    }
  };

  return (
    <div className="mx-auto w-full min-w-0 max-w-3xl">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (canSubmit) onSubmit();
        }}
        className="gemini-focus-glow relative w-full min-w-0 rounded-3xl border border-white/15 bg-[#12131c]/78 px-3.5 pt-3.5 pb-3 shadow-[0_24px_70px_-15px_rgba(0,0,0,0.88)] backdrop-blur-2xl transition-all duration-300 focus-within:border-[#9B72CB]/55 sm:px-5"
      >
        <div className="flex min-w-0 items-start gap-2.5 sm:gap-3">
          <span className="mt-1 hidden shrink-0 sm:inline-flex">
            <GeminiSparkle className="h-4 w-4" animate={isGenerating} />
          </span>
          <textarea
            ref={textareaRef}
            rows={1}
            value={prompt}
            onChange={(e) => onPromptChange(e.target.value)}
            onKeyDown={handleTextareaKeyDown}
            disabled={isGenerating}
            placeholder="Describe the Studio Ghibli animated video or photo you want to create..."
            aria-label="Story prompt"
            className="max-h-[148px] min-h-[30px] w-full min-w-0 resize-none bg-transparent text-sm leading-relaxed text-[#E3E3E3] placeholder-[#9AA0A6] focus:outline-none disabled:opacity-60 sm:text-[15px]"
          />
        </div>

        <div className="mt-3 flex w-full min-w-0 flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
            {/* Sleek Locked Studio Ghibli Edition Badge */}
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#10B981]/35 bg-[#0b0c13]/75 px-2.5 py-1 text-[11px] font-medium text-[#E3E3E3] sm:gap-1.5 sm:px-3 sm:py-1.5 sm:text-xs">
              <GeminiSparkle className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" />
              <span>
                Studio Ghibli<span className="hidden sm:inline"> Edition</span>
              </span>
            </span>

            {/* Output Mode Toggle: Animated Video vs Ghibli Photo */}
            <div
              role="group"
              aria-label="Output format"
              className="inline-flex items-center rounded-full border border-white/12 bg-[#0b0c13]/75 p-0.5"
            >
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => onOutputModeChange("video")}
                aria-pressed={outputMode === "video"}
                className={`inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-[11px] font-medium transition-all sm:px-2.5 sm:text-xs ${
                  outputMode === "video"
                    ? "bg-[#282A2C]/90 text-white shadow-sm"
                    : "text-[#9AA0A6] hover:text-[#E3E3E3]"
                }`}
              >
                <Film className="h-3.5 w-3.5 text-[#4285F4]" />
                <span>Animated Video</span>
              </button>
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => onOutputModeChange("images")}
                aria-pressed={outputMode === "images"}
                className={`inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-[11px] font-medium transition-all sm:px-2.5 sm:text-xs ${
                  outputMode === "images"
                    ? "bg-[#282A2C]/90 text-white shadow-sm"
                    : "text-[#9AA0A6] hover:text-[#E3E3E3]"
                }`}
              >
                <ImageIcon className="h-3.5 w-3.5 text-[#10B981]" />
                <span>Ghibli Photo</span>
              </button>
            </div>

            {/* Aspect Ratio Toggle: 16:9 Landscape vs 9:16 Vertical Reels */}
            <div
              role="group"
              aria-label="Aspect ratio"
              className="inline-flex items-center rounded-full border border-white/12 bg-[#0b0c13]/75 p-0.5"
            >
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => onAspectRatioChange("16:9")}
                aria-pressed={aspectRatio === "16:9"}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-medium transition-all sm:px-2.5 sm:text-xs ${
                  aspectRatio === "16:9"
                    ? "bg-[#282A2C]/90 text-white shadow-sm"
                    : "text-[#9AA0A6] hover:text-[#E3E3E3]"
                }`}
              >
                <RectangleHorizontal className="h-3.5 w-3.5 text-[#9B72CB]" />
                <span>16:9</span>
              </button>
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => onAspectRatioChange("9:16")}
                aria-pressed={aspectRatio === "9:16"}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-medium transition-all sm:px-2.5 sm:text-xs ${
                  aspectRatio === "9:16"
                    ? "bg-[#282A2C]/90 text-white shadow-sm"
                    : "text-[#9AA0A6] hover:text-[#E3E3E3]"
                }`}
              >
                <RectangleVertical className="h-3.5 w-3.5 text-[#4285F4]" />
                <span>9:16</span>
              </button>
            </div>
          </div>

          <div className="ml-auto flex items-center gap-2.5">
            <span className="hidden text-[11px] text-[#9AA0A6] sm:inline">
              Enter to generate
            </span>
            <button
              type="submit"
              disabled={!canSubmit}
              aria-label="Generate animated video"
              className={`flex h-9 w-9 items-center justify-center rounded-full transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-[#4285F4]/60 ${
                canSubmit
                  ? "bg-gradient-to-tr from-[#4285F4] via-[#9B72CB] to-[#10B981] text-white shadow-lg shadow-[#4285F4]/20 hover:brightness-110 active:scale-95"
                  : "cursor-not-allowed bg-[#282A2C] text-[#9AA0A6]/50"
              }`}
            >
              {isGenerating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ArrowUp className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
