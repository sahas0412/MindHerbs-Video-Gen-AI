"use client";

import { GeminiSparkle } from "@/components/GeminiSparkle";
import {
  APP_NAME,
  APP_VERSION,
  IMAGE_STYLES,
  type AspectRatio,
  type ImageStyle,
} from "@/lib/types";

interface HeaderProps {
  style?: ImageStyle;
  aspectRatio?: AspectRatio;
  isStudioView?: boolean;
  onResetHome?: () => void;
}

export function Header({
  style,
  aspectRatio,
  isStudioView = false,
  onResetHome,
}: HeaderProps) {
  return (
    <header className="sticky top-0 z-30 w-full border-b border-white/[0.08] bg-[#0b0c13]/55 backdrop-blur-xl">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-6">
        <button
          type="button"
          onClick={onResetHome}
          className="group flex items-center gap-2.5 text-left focus:outline-none"
          aria-label={`${APP_NAME} Home`}
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#1E1F20] transition-colors group-hover:bg-[#282A2C]">
            <GeminiSparkle className="h-4 w-4 transition-transform duration-300 group-hover:scale-110" />
          </span>
          <div className="flex flex-col leading-tight">
            <div className="flex items-center gap-2">
              <span className="font-display text-[15px] font-semibold tracking-tight text-[#E3E3E3] sm:text-base">
                {APP_NAME}
              </span>
              <span className="hidden items-center gap-1 rounded-full border border-white/10 bg-[#1E1F20] px-2 py-0.5 text-[11px] font-medium text-[#9AA0A6] sm:inline-flex">
                <span className="h-1.5 w-1.5 rounded-full bg-gradient-to-r from-[#4285F4] via-[#9B72CB] to-[#10B981]" />
                Studio
              </span>
            </div>
            <span className="mt-0.5 text-[11px] font-medium tracking-wide text-[#9AA0A6]">
              {APP_VERSION} · Ultra 4K · Realistic · Ghibli · Illustration
            </span>
          </div>
        </button>

        {isStudioView && (
          <div className="hidden items-center gap-2 sm:flex">
            {aspectRatio && (
              <span className="rounded-full border border-white/10 bg-[#1E1F20] px-2.5 py-1 text-xs font-medium text-[#C4C7C5]">
                {aspectRatio}
              </span>
            )}
            {style && (
              <div className="flex items-center gap-2 rounded-full border border-white/10 bg-[#1E1F20] px-3 py-1 text-xs text-[#E3E3E3]">
                <GeminiSparkle className="h-3.5 w-3.5" />
                <span>{IMAGE_STYLES[style].label}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
