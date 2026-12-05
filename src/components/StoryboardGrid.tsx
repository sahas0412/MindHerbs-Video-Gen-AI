"use client";

import { useState } from "react";
import {
  Check,
  ChevronDown,
  Download,
  Film,
  Lock,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import type { AspectRatio, OutputMode, SceneItem } from "@/lib/types";
import { estimateSceneDurationMs } from "@/lib/videoExporter";

interface StoryboardGridProps {
  outputMode: OutputMode;
  aspectRatio: AspectRatio;
  characterBible: string;
  characterSeed: number;
  onUpdateCharacterBible: (nextBible: string) => void;
  onApplyCharacterBibleToAll: () => void;
  scenes: SceneItem[];
  activeSceneIndex: number;
  imageStates: Record<number, "loading" | "loaded" | "error">;
  onSelectScene: (index: number) => void;
  onUpdateNarration: (sceneNumber: number, narration: string) => void;
  onUpdateImagePrompt: (sceneNumber: number, imagePrompt: string) => void;
  onRegenerateScene: (sceneNumber: number) => void;
  onDownloadSceneClip: (sceneNumber: number) => void;
}

export function StoryboardGrid({
  outputMode,
  aspectRatio,
  characterBible,
  characterSeed,
  onUpdateCharacterBible,
  onApplyCharacterBibleToAll,
  scenes,
  activeSceneIndex,
  imageStates,
  onSelectScene,
  onUpdateNarration,
  onUpdateImagePrompt,
  onRegenerateScene,
  onDownloadSceneClip,
}: StoryboardGridProps) {
  const [expandedPrompts, setExpandedPrompts] = useState<
    Record<number, boolean>
  >({});
  const [appliedFlash, setAppliedFlash] = useState(false);

  const togglePromptInspector = (sceneNumber: number) => {
    setExpandedPrompts((prev) => ({
      ...prev,
      [sceneNumber]: !prev[sceneNumber],
    }));
  };

  const handleApplyCharacter = () => {
    onApplyCharacterBibleToAll();
    setAppliedFlash(true);
    setTimeout(() => setAppliedFlash(false), 1800);
  };

  const isVertical = aspectRatio === "9:16";

  return (
    <section
      aria-label="Editable Storyboard Scenes"
      className="mx-auto mt-8 w-full max-w-6xl"
    >
      {/* Compact Editable Character Lock Pill */}
      <div className="mb-6 rounded-2xl border border-white/10 bg-[#1E1F20] p-3.5 sm:px-4">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 shrink-0">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#10B981]/30 bg-[#131314] px-2.5 py-1 text-[11px] font-medium text-[#10B981]">
              <Lock className="h-3 w-3" />
              Character Lock
            </span>
            <span className="rounded-full border border-white/10 bg-[#131314] px-2 py-0.5 text-[10px] text-[#9AA0A6]">
              Seed #{characterSeed}
            </span>
          </div>

          <div className="flex flex-1 items-center gap-2">
            <input
              type="text"
              value={characterBible}
              onChange={(e) => onUpdateCharacterBible(e.target.value)}
              aria-label="Character appearance lock description"
              className="w-full rounded-xl border border-white/10 bg-[#131314]/80 px-3 py-1.5 text-xs text-[#E3E3E3] placeholder-[#9AA0A6] focus:border-[#4285F4]/60 focus:outline-none"
            />
            <button
              type="button"
              onClick={handleApplyCharacter}
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/10 bg-[#282A2C] px-3 py-1.5 text-xs font-medium text-[#E3E3E3] transition-colors hover:border-white/20 hover:bg-[#343639]"
            >
              {appliedFlash ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[#10B981]" />
                  <span>Locked</span>
                </>
              ) : (
                <span>Apply &amp; Sync</span>
              )}
            </button>
          </div>
        </div>
      </div>

      <div className="mb-4 flex items-center justify-between px-1">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-[#9B72CB]" />
          <h3 className="font-display text-sm font-semibold tracking-tight text-[#E3E3E3]">
            {outputMode === "video"
              ? "Animated Ghibli Clips (4)"
              : "Ghibli Storyboard Scenes (4)"}
          </h3>
        </div>
        <span className="text-xs text-[#9AA0A6]">
          Character lock stays identical on Regenerate
        </span>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {scenes.map((scene, index) => {
          const isActive = index === activeSceneIndex;
          const imgStatus = imageStates[scene.sceneNumber] ?? "loading";
          const isLoading = imgStatus === "loading";
          const durationSec = Math.round(
            (scene.audioDurationMs ??
              estimateSceneDurationMs(scene.narration)) / 1000
          );
          const promptOpen = !!expandedPrompts[scene.sceneNumber];
          const hasVideoClip =
            outputMode === "video" && Boolean(scene.resolvedVideoUrl);

          return (
            <article
              key={scene.sceneNumber}
              className={`group flex flex-col overflow-hidden rounded-2xl border bg-[#1E1F20] transition-all duration-200 ${
                isActive
                  ? "border-[#9B72CB]/60 shadow-[0_0_24px_-8px_rgba(155,114,203,0.4)]"
                  : "border-white/10 hover:border-white/20 hover:bg-[#232527]"
              }`}
            >
              {/* Aspect-Aware Clickable Scene Preview */}
              <button
                type="button"
                onClick={() => onSelectScene(index)}
                aria-label={`Select Scene ${scene.sceneNumber}`}
                className={`relative w-full overflow-hidden bg-[#131314] text-left focus:outline-none ${
                  isVertical
                    ? "mx-auto aspect-[9/16] max-h-64"
                    : "aspect-video"
                }`}
              >
                {hasVideoClip ? (
                  <video
                    src={scene.resolvedVideoUrl}
                    autoPlay
                    loop
                    muted
                    playsInline
                    className={`h-full w-full object-cover ${
                      isLoading ? "opacity-0" : "opacity-100"
                    }`}
                  />
                ) : (
                  scene.resolvedImageUrl && (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={scene.resolvedImageUrl}
                      alt={`Storyboard Scene ${scene.sceneNumber}`}
                      className={`h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03] ${
                        isLoading ? "opacity-0" : "opacity-100"
                      }`}
                    />
                  )
                )}

                {isLoading && (
                  <div className="ai-shimmer absolute inset-0 flex flex-col items-center justify-center gap-1">
                    <span className="text-[11px] font-medium text-[#C4C7C5]">
                      {outputMode === "video"
                        ? "Animating clip..."
                        : "Rendering Ghibli..."}
                    </span>
                  </div>
                )}

                {imgStatus === "error" && (
                  <div className="absolute inset-0 flex items-center justify-center bg-[#1E1F20] px-3 text-center text-[11px] text-[#9AA0A6]">
                    Click Regenerate to refresh frame
                  </div>
                )}

                <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between p-2.5">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium backdrop-blur-md ${
                      isActive
                        ? "bg-gradient-to-r from-[#4285F4]/90 to-[#9B72CB]/90 text-white"
                        : "border border-white/15 bg-[#131314]/75 text-[#E3E3E3]"
                    }`}
                  >
                    {hasVideoClip && <Film className="h-2.5 w-2.5" />}
                    Scene {scene.sceneNumber}
                  </span>
                  <span className="rounded-full border border-white/10 bg-[#131314]/75 px-2 py-0.5 text-[10px] text-[#C4C7C5] backdrop-blur-md">
                    ~{durationSec}s
                  </span>
                </div>
              </button>

              {/* Editable Narration & Controls */}
              <div className="flex flex-1 flex-col gap-3 p-3.5">
                <div className="flex-1">
                  <label
                    htmlFor={`scene-narration-${scene.sceneNumber}`}
                    className="mb-1.5 block text-[11px] font-medium uppercase tracking-wider text-[#9AA0A6]"
                  >
                    Subtitle &amp; Voiceover
                  </label>
                  <textarea
                    id={`scene-narration-${scene.sceneNumber}`}
                    rows={3}
                    value={scene.narration}
                    onChange={(e) =>
                      onUpdateNarration(scene.sceneNumber, e.target.value)
                    }
                    placeholder="Enter narration for this scene..."
                    className="w-full resize-none rounded-xl border border-white/10 bg-[#131314]/70 px-3 py-2 text-xs leading-relaxed text-[#E3E3E3] placeholder-[#9AA0A6]/60 transition-colors focus:border-[#4285F4]/60 focus:outline-none"
                  />
                </div>

                {promptOpen && (
                  <div>
                    <label
                      htmlFor={`scene-prompt-${scene.sceneNumber}`}
                      className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-[#9AA0A6]"
                    >
                      Locked Visual Prompt
                    </label>
                    <textarea
                      id={`scene-prompt-${scene.sceneNumber}`}
                      rows={3}
                      value={scene.imagePrompt}
                      onChange={(e) =>
                        onUpdateImagePrompt(scene.sceneNumber, e.target.value)
                      }
                      className="w-full resize-none rounded-xl border border-white/10 bg-[#131314]/70 px-3 py-2 text-[11px] leading-relaxed text-[#C4C7C5] focus:border-[#9B72CB]/60 focus:outline-none"
                    />
                  </div>
                )}

                <div className="flex items-center justify-between gap-1.5 pt-0.5">
                  <button
                    type="button"
                    onClick={() => togglePromptInspector(scene.sceneNumber)}
                    className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] text-[#9AA0A6] transition-colors hover:bg-[#282A2C] hover:text-[#E3E3E3]"
                  >
                    <span>Prompt</span>
                    <ChevronDown
                      className={`h-3 w-3 transition-transform ${
                        promptOpen ? "rotate-180" : ""
                      }`}
                    />
                  </button>

                  <div className="flex items-center gap-1.5">
                    {!isLoading &&
                      (scene.resolvedVideoUrl || scene.resolvedImageUrl) && (
                        <button
                          type="button"
                          onClick={() =>
                            onDownloadSceneClip(scene.sceneNumber)
                          }
                          title={
                            hasVideoClip
                              ? `Download Scene ${scene.sceneNumber} video clip`
                              : `Download Scene ${scene.sceneNumber} image`
                          }
                          className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-[#131314]/70 px-2.5 py-1.5 text-[11px] font-medium text-[#10B981] transition-colors hover:border-[#10B981]/40 hover:bg-[#282A2C]"
                        >
                          <Download className="h-3 w-3" />
                          <span>{hasVideoClip ? "Clip" : "Save"}</span>
                        </button>
                      )}

                    <button
                      type="button"
                      disabled={isLoading}
                      onClick={() => onRegenerateScene(scene.sceneNumber)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#282A2C]/80 px-2.5 py-1.5 text-[11px] font-medium text-[#E3E3E3] transition-colors hover:border-white/20 hover:bg-[#282A2C] disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`h-3 w-3 ${isLoading ? "animate-spin" : ""}`}
                      />
                      <span>Regenerate</span>
                    </button>
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
