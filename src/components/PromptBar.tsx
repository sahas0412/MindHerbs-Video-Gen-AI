"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  ArrowUp,
  Check,
  ChevronDown,
  Film,
  Image as ImageIcon,
  Loader2,
  Palette,
} from "lucide-react";
import {
  ANIMATION_STYLES,
  type AnimationStyle,
  type OutputMode,
} from "@/lib/types";
import { GeminiSparkle } from "@/components/GeminiSparkle";

interface PromptBarProps {
  prompt: string;
  onPromptChange: (value: string) => void;
  style: AnimationStyle;
  onStyleChange: (style: AnimationStyle) => void;
  outputMode: OutputMode;
  onOutputModeChange: (mode: OutputMode) => void;
  onSubmit: () => void;
  isGenerating: boolean;
  dropdownDirection?: "up" | "down";
}

export function PromptBar({
  prompt,
  onPromptChange,
  style,
  onStyleChange,
  outputMode,
  onOutputModeChange,
  onSubmit,
  isGenerating,
  dropdownDirection = "up",
}: PromptBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 148)}px`;
  }, [prompt]);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(event.target as Node)
      ) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen]);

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
    <div className="mx-auto w-full max-w-3xl">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (canSubmit) onSubmit();
        }}
        className="gemini-focus-glow relative rounded-3xl border border-white/10 bg-[#1E1F20] px-4 pt-3.5 pb-3 shadow-[0_18px_50px_-15px_rgba(0,0,0,0.75)] transition-all duration-300 focus-within:border-[#9B72CB]/45 sm:px-5"
      >
        <div className="flex items-start gap-3">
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
            placeholder="Describe your animated story idea..."
            aria-label="Story prompt"
            className="max-h-[148px] min-h-[30px] w-full resize-none bg-transparent text-[15px] leading-relaxed text-[#E3E3E3] placeholder-[#9AA0A6] focus:outline-none disabled:opacity-60"
          />
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            {/* Output Mode Toggle: Animation Videos vs Story Images */}
            <div
              role="group"
              aria-label="Output format"
              className="inline-flex items-center rounded-full border border-white/10 bg-[#131314]/85 p-0.5"
            >
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => onOutputModeChange("video")}
                aria-pressed={outputMode === "video"}
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-all ${
                  outputMode === "video"
                    ? "bg-[#282A2C] text-white shadow-sm"
                    : "text-[#9AA0A6] hover:text-[#E3E3E3]"
                }`}
              >
                <Film className="h-3.5 w-3.5 text-[#4285F4]" />
                <span>Animation Videos</span>
              </button>
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => onOutputModeChange("images")}
                aria-pressed={outputMode === "images"}
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-all ${
                  outputMode === "images"
                    ? "bg-[#282A2C] text-white shadow-sm"
                    : "text-[#9AA0A6] hover:text-[#E3E3E3]"
                }`}
              >
                <ImageIcon className="h-3.5 w-3.5 text-[#10B981]" />
                <span>Story Images</span>
              </button>
            </div>

            {/* Compact Animation Style Pill Dropdown */}
            <div ref={menuContainerRef} className="relative">
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => setMenuOpen((prev) => !prev)}
                aria-haspopup="listbox"
                aria-expanded={menuOpen}
                aria-label="Select animation style"
                className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#131314]/80 px-3 py-1.5 text-xs font-medium text-[#E3E3E3] transition-colors hover:border-white/20 hover:bg-[#282A2C] focus:outline-none disabled:opacity-50"
              >
                <Palette className="h-3.5 w-3.5 text-[#9B72CB]" />
                <span className="max-w-[150px] truncate sm:max-w-none">
                  {style}
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-[#9AA0A6] transition-transform duration-200 ${
                    menuOpen ? "rotate-180" : ""
                  }`}
                />
              </button>

              {menuOpen && (
                <div
                  role="listbox"
                  aria-label="Animation styles"
                  className={`absolute left-0 z-50 w-64 rounded-2xl border border-white/10 bg-[#1E1F20] p-1.5 shadow-2xl shadow-black/80 backdrop-blur-xl ${
                    dropdownDirection === "up"
                      ? "bottom-full mb-2"
                      : "top-full mt-2"
                  }`}
                >
                  <div className="px-2.5 py-1.5 text-[11px] font-medium uppercase tracking-wider text-[#9AA0A6]">
                    Animation Style
                  </div>
                  {ANIMATION_STYLES.map((option) => {
                    const selected = option === style;
                    return (
                      <button
                        key={option}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onClick={() => {
                          onStyleChange(option);
                          setMenuOpen(false);
                        }}
                        className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs transition-colors ${
                          selected
                            ? "bg-[#282A2C] font-medium text-white"
                            : "text-[#C4C7C5] hover:bg-[#282A2C]/70 hover:text-white"
                        }`}
                      >
                        <span>{option}</span>
                        {selected && (
                          <Check className="h-3.5 w-3.5 text-[#10B981]" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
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
