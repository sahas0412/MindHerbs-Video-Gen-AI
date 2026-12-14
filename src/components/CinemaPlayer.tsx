"use client";

import { useEffect, useRef, useState } from "react";
import {
  Captions,
  ChevronDown,
  Play,
  RefreshCw,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  GEMINI_VOICES,
  type AspectRatio,
  type OutputMode,
  type SceneItem,
} from "@/lib/types";
import { estimateSceneDurationMs } from "@/lib/videoExporter";
import { GeminiSparkle } from "@/components/GeminiSparkle";

interface CinemaPlayerProps {
  title: string;
  outputMode: OutputMode;
  aspectRatio: AspectRatio;
  scenes: SceneItem[];
  activeSceneIndex: number;
  onSelectScene: (index: number) => void;
  isPlaying: boolean;
  onPlayingChange: (playing: boolean) => void;
  showSubtitles: boolean;
  onToggleSubtitles: () => void;
  selectedVoice: string;
  onVoiceChange: (voiceId: string) => void;
  imageStates: Record<number, "loading" | "loaded" | "error">;
  onImageLoad: (sceneNumber: number) => void;
  onImageError: (sceneNumber: number) => void;
  onRetrySceneImage: (sceneNumber: number) => void;
}

export function CinemaPlayer({
  title,
  outputMode,
  aspectRatio,
  scenes,
  activeSceneIndex,
  onSelectScene,
  isPlaying,
  onPlayingChange,
  showSubtitles,
  onToggleSubtitles,
  selectedVoice,
  onVoiceChange,
  imageStates,
  onImageLoad,
  onImageError,
  onRetrySceneImage,
}: CinemaPlayerProps) {
  const [isMuted, setIsMuted] = useState(false);
  const [voiceMenuOpen, setVoiceMenuOpen] = useState(false);
  const [progressState, setProgressState] = useState<{
    sceneNumber: number;
    pct: number;
  }>({ sceneNumber: 1, pct: 0 });

  const voiceDropdownRef = useRef<HTMLDivElement | null>(null);
  const videoRefs = useRef<Record<number, HTMLVideoElement | null>>({});
  const isPlayingRef = useRef(isPlaying);
  const activeIndexRef = useRef(activeSceneIndex);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    activeIndexRef.current = activeSceneIndex;
  }, [activeSceneIndex]);

  useEffect(() => {
    if (!voiceMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        voiceDropdownRef.current &&
        !voiceDropdownRef.current.contains(e.target as Node)
      ) {
        setVoiceMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [voiceMenuOpen]);

  const activeScene = scenes[activeSceneIndex];
  const activeImageStatus = activeScene
    ? imageStates[activeScene.sceneNumber] ?? "loading"
    : "loading";

  useEffect(() => {
    Object.entries(videoRefs.current).forEach(([numStr, vid]) => {
      if (!vid) return;
      const num = Number(numStr);
      if (activeScene && num === activeScene.sceneNumber && isPlaying) {
        vid.currentTime = 0;
        void vid.play().catch(() => {});
      } else {
        vid.pause();
      }
    });
  }, [activeScene, isPlaying]);

  // Synced Gemini WAV voiceover + seamless Web Speech API fallback
  useEffect(() => {
    if (!activeScene || !isPlaying || activeImageStatus === "loading") {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      return;
    }

    const currentSceneNumber = activeScene.sceneNumber;
    let cancelled = false;
    let advanced = false;
    const estimatedMs =
      activeScene.audioDurationMs ??
      estimateSceneDurationMs(activeScene.narration);
    const startTs = performance.now();

    const advanceToNext = () => {
      if (cancelled || advanced || !isPlayingRef.current) return;
      advanced = true;
      const currentIdx = activeIndexRef.current;
      if (currentIdx < scenes.length - 1) {
        onSelectScene(currentIdx + 1);
      } else {
        onPlayingChange(false);
        setProgressState({ sceneNumber: currentSceneNumber, pct: 100 });
      }
    };

    const progressInterval = window.setInterval(() => {
      if (cancelled) return;
      const elapsed = performance.now() - startTs;
      setProgressState({
        sceneNumber: currentSceneNumber,
        pct: Math.min(98, (elapsed / estimatedMs) * 100),
      });
    }, 80);

    let pauseAfterSpeechTimeout: number | undefined;
    let safetyWatchdogTimeout: number | undefined;
    let audioEl: HTMLAudioElement | null = null;

    if (!isMuted && activeScene.resolvedAudioUrl) {
      audioEl = new Audio(activeScene.resolvedAudioUrl);
      audioEl.onended = () => {
        if (cancelled) return;
        setProgressState({ sceneNumber: currentSceneNumber, pct: 100 });
        pauseAfterSpeechTimeout = window.setTimeout(advanceToNext, 420);
      };
      audioEl.onerror = () => {
        if (cancelled) return;
        safetyWatchdogTimeout = window.setTimeout(advanceToNext, estimatedMs);
      };
      void audioEl.play().catch(() => {
        if (!cancelled) {
          safetyWatchdogTimeout = window.setTimeout(advanceToNext, estimatedMs);
        }
      });
      safetyWatchdogTimeout = window.setTimeout(
        advanceToNext,
        estimatedMs + 3500
      );
    } else if (
      !isMuted &&
      typeof window !== "undefined" &&
      "speechSynthesis" in window &&
      typeof SpeechSynthesisUtterance !== "undefined"
    ) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(activeScene.narration);
      utterance.lang = "en-US";
      utterance.rate = 0.96;
      const speechStartTs = performance.now();

      utterance.onend = () => {
        if (cancelled) return;
        const speechElapsed = performance.now() - speechStartTs;
        if (speechElapsed < 1200) {
          pauseAfterSpeechTimeout = window.setTimeout(
            advanceToNext,
            Math.max(1500, estimatedMs - speechElapsed)
          );
          return;
        }
        setProgressState({ sceneNumber: currentSceneNumber, pct: 100 });
        pauseAfterSpeechTimeout = window.setTimeout(advanceToNext, 420);
      };

      utterance.onerror = () => {
        if (cancelled) return;
        const elapsed = performance.now() - speechStartTs;
        pauseAfterSpeechTimeout = window.setTimeout(
          advanceToNext,
          Math.max(1500, estimatedMs - elapsed)
        );
      };

      window.speechSynthesis.speak(utterance);
      safetyWatchdogTimeout = window.setTimeout(
        advanceToNext,
        estimatedMs + 3000
      );
    } else {
      safetyWatchdogTimeout = window.setTimeout(advanceToNext, estimatedMs);
    }

    return () => {
      cancelled = true;
      window.clearInterval(progressInterval);
      if (pauseAfterSpeechTimeout) window.clearTimeout(pauseAfterSpeechTimeout);
      if (safetyWatchdogTimeout) window.clearTimeout(safetyWatchdogTimeout);
      if (audioEl) {
        audioEl.pause();
        audioEl.src = "";
      }
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [
    activeScene,
    activeSceneIndex,
    activeImageStatus,
    isPlaying,
    isMuted,
    scenes.length,
    onSelectScene,
    onPlayingChange,
  ]);

  if (!activeScene) return null;

  const sceneProgressPct =
    progressState.sceneNumber === activeScene.sceneNumber
      ? progressState.pct
      : 0;

  const currentVoiceMeta =
    GEMINI_VOICES.find((v) => v.id === selectedVoice) ?? GEMINI_VOICES[0];

  const isVertical = aspectRatio === "9:16";

  return (
    <div className="mx-auto w-full max-w-4xl">
      {/* Studio Title & Voice / Subtitles Controls Row */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex min-w-0 items-center gap-2.5">
          <GeminiSparkle className="h-4 w-4 shrink-0" animate={isPlaying} />
          <h2 className="font-display truncate text-base font-semibold tracking-tight text-[#E3E3E3] sm:text-lg">
            {title}
          </h2>
        </div>

        {outputMode === "video" && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onToggleSubtitles}
              aria-pressed={showSubtitles}
              aria-label={showSubtitles ? "Hide subtitles" : "Show subtitles"}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                showSubtitles
                  ? "border-[#4285F4]/40 bg-[#1E1F20] text-[#E3E3E3]"
                  : "border-white/10 bg-[#1E1F20] text-[#9AA0A6] hover:text-white"
              }`}
            >
              <Captions
                className={`h-3.5 w-3.5 ${
                  showSubtitles ? "text-[#4285F4]" : "text-[#9AA0A6]"
                }`}
              />
              <span>Subtitles: {showSubtitles ? "On" : "Off"}</span>
            </button>

            <button
              type="button"
              onClick={() => setIsMuted((prev) => !prev)}
              aria-label={isMuted ? "Unmute voiceover" : "Mute voiceover"}
              title={isMuted ? "Unmute voiceover" : "Mute voiceover"}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-[#1E1F20] text-[#C4C7C5] transition-colors hover:bg-[#282A2C] hover:text-white"
            >
              {isMuted ? (
                <VolumeX className="h-3.5 w-3.5 text-[#9AA0A6]" />
              ) : (
                <Volume2 className="h-3.5 w-3.5 text-[#10B981]" />
              )}
            </button>

            <div ref={voiceDropdownRef} className="relative">
              <button
                type="button"
                onClick={() => setVoiceMenuOpen((prev) => !prev)}
                aria-label="Select narrator voice"
                aria-expanded={voiceMenuOpen}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#1E1F20] px-3 py-1.5 text-xs font-medium text-[#E3E3E3] transition-colors hover:border-white/20 hover:bg-[#282A2C]"
              >
                <span className="text-[#9AA0A6]">Voice:</span>
                <span>{currentVoiceMeta.label}</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-[#9AA0A6] transition-transform ${
                    voiceMenuOpen ? "rotate-180" : ""
                  }`}
                />
              </button>

              {voiceMenuOpen && (
                <div className="absolute right-0 top-full z-40 mt-2 w-60 rounded-2xl border border-white/10 bg-[#1E1F20] p-1.5 shadow-2xl shadow-black/80">
                  <div className="px-2.5 py-1.5 text-[11px] font-medium uppercase tracking-wider text-[#9AA0A6]">
                    Narrator Voice
                  </div>
                  {GEMINI_VOICES.map((voice) => {
                    const active = voice.id === selectedVoice;
                    return (
                      <button
                        key={voice.id}
                        type="button"
                        onClick={() => {
                          onVoiceChange(voice.id);
                          setVoiceMenuOpen(false);
                        }}
                        className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs transition-colors ${
                          active
                            ? "bg-[#282A2C] font-medium text-white"
                            : "text-[#C4C7C5] hover:bg-[#282A2C]/70 hover:text-white"
                        }`}
                      >
                        <span>{voice.label}</span>
                        <span className="text-[10px] text-[#9AA0A6]">
                          {voice.description}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Dynamic 16:9 or 9:16 Cinema Frame */}
      <div
        className={`group relative overflow-hidden rounded-2xl border border-white/10 bg-[#1E1F20] shadow-[0_24px_70px_-20px_rgba(0,0,0,0.85)] ${
          isVertical
            ? "mx-auto aspect-[9/16] max-h-[640px] w-full max-w-[360px]"
            : "aspect-video w-full"
        }`}
      >
        {scenes.map((scene, index) => {
          const isCurrent = index === activeSceneIndex;
          const kbClass = `animate-kb-${index % 4}`;
          const imgSrc = scene.resolvedImageUrl;
          const vidSrc =
            outputMode === "video" ? scene.resolvedVideoUrl : undefined;

          return (
            <div
              key={`${scene.sceneNumber}-${scene.seed}-${vidSrc ?? imgSrc ?? "pending"}`}
              className={`absolute inset-0 transition-opacity duration-500 ease-out ${
                isCurrent
                  ? "z-10 opacity-100"
                  : "pointer-events-none z-0 opacity-0"
              }`}
            >
              {vidSrc ? (
                <video
                  ref={(el) => {
                    videoRefs.current[scene.sceneNumber] = el;
                  }}
                  src={vidSrc}
                  muted
                  loop
                  playsInline
                  autoPlay={isPlaying}
                  onLoadedData={() => onImageLoad(scene.sceneNumber)}
                  className="h-full w-full object-cover"
                />
              ) : (
                imgSrc && (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={imgSrc}
                    alt={title || `Scene ${scene.sceneNumber}`}
                    onLoad={() => onImageLoad(scene.sceneNumber)}
                    onError={() => onImageError(scene.sceneNumber)}
                    className={`h-full w-full object-cover ${
                      outputMode === "video"
                        ? `will-change-transform ${isCurrent ? kbClass : ""} ${
                            !isPlaying && isCurrent ? "kb-paused" : ""
                          }`
                        : ""
                    }`}
                  />
                )
              )}
            </div>
          );
        })}

        {activeImageStatus === "loading" && (
          <div className="ai-shimmer absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-[#1E1F20]/95 px-4 text-center">
            <GeminiSparkle className="h-7 w-7 animate-spin" />
            <p className="text-xs font-medium tracking-wide text-[#C4C7C5]">
              {outputMode === "video"
                ? "Animating your Studio Ghibli video (~35-45s)..."
                : "Generating high-detail Studio Ghibli photo..."}
            </p>
          </div>
        )}

        {activeImageStatus === "error" && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-[#1E1F20]/95 px-4 text-center">
            <p className="text-sm text-[#C4C7C5]">
              Visual took too long to render.
            </p>
            <button
              type="button"
              onClick={() => onRetrySceneImage(activeScene.sceneNumber)}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-[#282A2C] px-4 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#343639]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
          </div>
        )}

        {/* Top-left Status Badge Pill */}
        <div className="pointer-events-none absolute left-4 top-4 z-30 flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-[#131314]/70 px-3 py-1 text-xs font-medium text-[#E3E3E3] backdrop-blur-md">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isPlaying ? "animate-pulse bg-[#10B981]" : "bg-[#4285F4]"
              }`}
            />
            {outputMode === "images"
              ? "Ghibli Photo"
              : scenes.length === 1
                ? activeScene.videoSource &&
                  activeScene.videoSource !== "motion-2.5d"
                  ? "AI Animated Video"
                  : "Animated Video"
                : `Scene ${activeScene.sceneNumber} / ${scenes.length}`}
          </span>
        </div>

        {/* Center Play Overlay when Video is Paused & Loaded */}
        {outputMode === "video" && !isPlaying && activeImageStatus === "loaded" && (
          <button
            type="button"
            onClick={() => onPlayingChange(true)}
            aria-label="Play animation"
            className="absolute inset-0 z-[25] flex items-center justify-center bg-black/15 opacity-0 transition-opacity duration-200 group-hover:opacity-100 focus:opacity-100 focus:outline-none"
          >
            <span className="flex h-14 w-14 items-center justify-center rounded-full border border-white/20 bg-[#131314]/80 text-white shadow-xl backdrop-blur-md transition-transform hover:scale-105">
              <Play className="ml-0.5 h-6 w-6 fill-current" />
            </span>
          </button>
        )}

        {/* Optional Outfit-Styled Synced Subtitles (Video Mode Only) */}
        {outputMode === "video" && showSubtitles && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-[#131314]/85 via-[#131314]/35 to-transparent px-4 pb-8 pt-14 sm:px-6 sm:pb-9">
            <div className="mx-auto max-w-2xl text-center">
              <p
                style={{ fontFamily: "var(--font-outfit), sans-serif" }}
                className={`inline-block rounded-xl border border-white/15 bg-[#131314]/80 px-4 py-2 font-semibold leading-relaxed tracking-[0.015em] text-[#F8FAFC] shadow-[0_6px_24px_rgba(0,0,0,0.6)] backdrop-blur-md [text-shadow:0_2px_8px_rgba(0,0,0,0.65)] ${
                  isVertical ? "text-xs sm:text-sm" : "text-xs sm:px-5 sm:py-2.5 sm:text-base"
                }`}
              >
                {activeScene.narration}
              </p>
            </div>
          </div>
        )}

        {/* Bottom Progress Scrubber (Video Mode Only) */}
        {outputMode === "video" && (
          <div className="absolute inset-x-4 bottom-3 z-30 flex items-center gap-1.5">
            {scenes.map((scene, idx) => {
              const isPast = idx < activeSceneIndex;
              const isCurrent = idx === activeSceneIndex;
              const widthPct = isPast
                ? 100
                : isCurrent
                  ? isPlaying
                    ? sceneProgressPct
                    : 100
                  : 0;

              return (
                <button
                  key={scene.sceneNumber}
                  type="button"
                  onClick={() => onSelectScene(idx)}
                  aria-label={`Jump to Scene ${scene.sceneNumber}`}
                  className="group/seg relative h-1.5 flex-1 overflow-hidden rounded-full bg-white/20 transition-all hover:h-2 focus:outline-none"
                >
                  <span
                    className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-[#4285F4] via-[#9B72CB] to-[#10B981] transition-[width] duration-150"
                    style={{ width: `${widthPct}%` }}
                  />
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
