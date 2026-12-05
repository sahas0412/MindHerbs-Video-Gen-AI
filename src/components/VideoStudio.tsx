"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Download,
  Loader2,
  Pause,
  Play,
  Plus,
  X,
} from "lucide-react";
import {
  ANIMATION_STYLES,
  GEMINI_VOICES,
  type AnimationStyle,
  type GeneratedStoryResponse,
  type OutputMode,
  type SceneItem,
  type StarterPrompt,
} from "@/lib/types";
import {
  buildPollinationsImageUrl,
  createRandomSeed,
} from "@/lib/pollinations";
import { renderAnimatedSceneClip } from "@/lib/clipAnimator";
import {
  exportAnimatedVideo,
  triggerBlobDownload,
} from "@/lib/videoExporter";
import { Header } from "@/components/Header";
import { HeroEmptyState } from "@/components/HeroEmptyState";
import { PromptBar } from "@/components/PromptBar";
import { StudioSkeleton } from "@/components/StudioSkeleton";
import { CinemaPlayer } from "@/components/CinemaPlayer";
import { StoryboardGrid } from "@/components/StoryboardGrid";
import { Footer } from "@/components/Footer";

type ImageLoadState = "loading" | "loaded" | "error";

async function measureAudioDurationMs(audioUrl: string): Promise<number | undefined> {
  return new Promise((resolve) => {
    const audio = new Audio();
    audio.preload = "metadata";
    audio.onloadedmetadata = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        resolve(Math.round(audio.duration * 1000 + 350));
      } else {
        resolve(undefined);
      }
    };
    audio.onerror = () => resolve(undefined);
    audio.src = audioUrl;
  });
}

async function fetchNaturalVoiceover(
  text: string,
  voice: string,
  signal: AbortSignal
): Promise<{ audioUrl?: string; durationMs?: number }> {
  try {
    const res = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, voice }),
      signal,
    });
    if (!res.ok) return {};
    const data = (await res.json()) as {
      status?: string;
      audioDataUrl?: string;
    };
    if (data.status === "ok" && data.audioDataUrl) {
      const durationMs = await measureAudioDurationMs(data.audioDataUrl);
      return { audioUrl: data.audioDataUrl, durationMs };
    }
    return {};
  } catch {
    return {};
  }
}

async function tryCloudVideoClip(
  prompt: string,
  seed: number,
  signal: AbortSignal
): Promise<{ videoUrl?: string; provider?: string }> {
  try {
    const res = await fetch("/api/scene-video", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, seed }),
      signal,
    });
    if (!res.ok) return {};
    const data = (await res.json()) as {
      status?: string;
      provider?: string;
      videoDataUrl?: string;
      interactionId?: string;
    };

    if (data.status === "done" && data.videoDataUrl) {
      return { videoUrl: data.videoDataUrl, provider: data.provider };
    }

    if (data.status === "pending" && data.interactionId) {
      for (let i = 0; i < 24; i++) {
        if (signal.aborted) return {};
        await new Promise((r) => setTimeout(r, 3000));
        const pollRes = await fetch(
          `/api/scene-video?interactionId=${encodeURIComponent(data.interactionId)}`,
          { signal }
        );
        if (!pollRes.ok) return {};
        const poll = (await pollRes.json()) as {
          status?: string;
          provider?: string;
          videoDataUrl?: string;
        };
        if (poll.status === "done" && poll.videoDataUrl) {
          return { videoUrl: poll.videoDataUrl, provider: poll.provider };
        }
        if (poll.status === "fallback_motion") return {};
      }
    }
    return {};
  } catch {
    return {};
  }
}

async function resolveSceneImageAsset(
  scene: SceneItem,
  style: AnimationStyle,
  signal: AbortSignal
): Promise<{ url: string; provider?: string }> {
  const startRes = await fetch("/api/scene-image", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      imageUrl: scene.imageUrl,
      prompt: scene.imagePrompt,
      seed: scene.seed,
      style,
    }),
    signal,
  });

  if (!startRes.ok) {
    throw new Error(`Failed to request Scene ${scene.sceneNumber} visual.`);
  }

  const startData = (await startRes.json()) as {
    status?: "done" | "pending" | "error";
    provider?: string;
    dataUrl?: string;
    jobId?: string;
  };

  if (startData.status === "done" && startData.dataUrl) {
    return { url: startData.dataUrl, provider: startData.provider };
  }

  if (startData.status !== "pending" || !startData.jobId) {
    throw new Error(`Unable to start Scene ${scene.sceneNumber} visual.`);
  }

  const jobId = startData.jobId;
  for (let attempt = 0; attempt < 55; attempt++) {
    if (signal.aborted) {
      throw new DOMException("Cancelled", "AbortError");
    }

    await new Promise((resolve) => setTimeout(resolve, 2000));
    if (signal.aborted) {
      throw new DOMException("Cancelled", "AbortError");
    }

    const pollRes = await fetch(
      `/api/scene-image?jobId=${encodeURIComponent(jobId)}`,
      { signal }
    );
    if (!pollRes.ok) continue;

    const pollData = (await pollRes.json()) as {
      status?: "done" | "pending" | "error";
      proxyUrl?: string;
      dataUrl?: string;
    };

    if (pollData.status === "error") {
      throw new Error(`Scene ${scene.sceneNumber} generation failed.`);
    }

    if (pollData.status === "done") {
      if (pollData.dataUrl) {
        return { url: pollData.dataUrl, provider: startData.provider };
      }
      if (pollData.proxyUrl) {
        const imgRes = await fetch(pollData.proxyUrl, { signal });
        if (!imgRes.ok) {
          throw new Error(`Failed to fetch Scene ${scene.sceneNumber} image.`);
        }
        const blob = await imgRes.blob();
        return {
          url: URL.createObjectURL(blob),
          provider: startData.provider,
        };
      }
    }
  }

  throw new Error(`Scene ${scene.sceneNumber} timed out while rendering.`);
}

export function VideoStudio() {
  const [prompt, setPrompt] = useState("");
  const [style, setStyle] = useState<AnimationStyle>(ANIMATION_STYLES[0]);
  const [outputMode, setOutputMode] = useState<OutputMode>("video");
  const [selectedVoice, setSelectedVoice] = useState<string>(
    GEMINI_VOICES[0].id
  );
  const [showSubtitles, setShowSubtitles] = useState(true);

  const [isGenerating, setIsGenerating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [story, setStory] = useState<GeneratedStoryResponse | null>(null);
  const [activeSceneIndex, setActiveSceneIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [hasCompletedPlayback, setHasCompletedPlayback] = useState(false);

  const [imageStates, setImageStates] = useState<Record<number, ImageLoadState>>(
    {}
  );

  const [exportProgress, setExportProgress] = useState<{
    active: boolean;
    percent: number;
    stage: string;
  }>({ active: false, percent: 0, stage: "" });

  const exportAbortRef = useRef<AbortController | null>(null);
  const pipelineAbortRef = useRef<AbortController | null>(null);
  const createdBlobUrlsRef = useRef<Set<string>>(new Set());
  const clipRenderQueueRef = useRef<Promise<void>>(Promise.resolve());

  const revokeAllCreatedBlobs = useCallback(() => {
    createdBlobUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    createdBlobUrlsRef.current.clear();
  }, []);

  useEffect(() => {
    return () => {
      pipelineAbortRef.current?.abort();
      exportAbortRef.current?.abort();
      revokeAllCreatedBlobs();
    };
  }, [revokeAllCreatedBlobs]);

  const stopPlayback = useCallback(() => {
    setIsPlaying(false);
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const updateScene = useCallback(
    (sceneNumber: number, updater: (scene: SceneItem) => SceneItem) => {
      setStory((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          scenes: prev.scenes.map((scene) =>
            scene.sceneNumber === sceneNumber ? updater(scene) : scene
          ),
        };
      });
    },
    []
  );

  const enqueueClipRender = useCallback(
    (
      scene: SceneItem,
      imageUrl: string,
      audioDataUrl: string | undefined,
      subtitlesEnabled: boolean,
      signal: AbortSignal
    ) => {
      clipRenderQueueRef.current = clipRenderQueueRef.current.then(async () => {
        if (signal.aborted) return;
        try {
          const clip = await renderAnimatedSceneClip({
            scene,
            imageUrl,
            audioDataUrl,
            showSubtitles: subtitlesEnabled,
            signal,
          });
          if (signal.aborted) {
            URL.revokeObjectURL(clip.blobUrl);
            return;
          }
          createdBlobUrlsRef.current.add(clip.blobUrl);
          updateScene(scene.sceneNumber, (current) => ({
            ...current,
            resolvedVideoUrl: clip.blobUrl,
            videoSource: "motion-2.5d",
          }));
          setImageStates((prev) => ({ ...prev, [scene.sceneNumber]: "loaded" }));
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") return;
          // Fallback to still image cleanly if clip MediaRecorder is unavailable
          setImageStates((prev) => ({ ...prev, [scene.sceneNumber]: "loaded" }));
        }
      });
    },
    [updateScene]
  );

  const resolveSingleScenePipeline = useCallback(
    async (
      scene: SceneItem,
      storyStyle: AnimationStyle,
      mode: OutputMode,
      voice: string,
      subtitlesEnabled: boolean,
      signal: AbortSignal
    ) => {
      try {
        // Run natural Gemini 3.8 TTS voiceover + HD image (and cloud video check) concurrently
        const ttsPromise = fetchNaturalVoiceover(scene.narration, voice, signal);

        if (mode === "video") {
          const cloudVid = await tryCloudVideoClip(
            scene.imagePrompt,
            scene.seed,
            signal
          );
          if (signal.aborted) return;
          if (cloudVid.videoUrl) {
            const tts = await ttsPromise;
            updateScene(scene.sceneNumber, (current) => ({
              ...current,
              resolvedVideoUrl: cloudVid.videoUrl,
              videoSource: cloudVid.provider,
              resolvedAudioUrl: tts.audioUrl,
              audioDurationMs: tts.durationMs,
            }));
            setImageStates((prev) => ({
              ...prev,
              [scene.sceneNumber]: "loaded",
            }));
            return;
          }
        }

        const [imgAsset, tts] = await Promise.all([
          resolveSceneImageAsset(scene, storyStyle, signal),
          ttsPromise,
        ]);

        if (signal.aborted) {
          if (imgAsset.url.startsWith("blob:")) {
            URL.revokeObjectURL(imgAsset.url);
          }
          return;
        }

        if (imgAsset.url.startsWith("blob:")) {
          createdBlobUrlsRef.current.add(imgAsset.url);
        }

        updateScene(scene.sceneNumber, (current) => ({
          ...current,
          resolvedImageUrl: imgAsset.url,
          visualSource: imgAsset.provider,
          resolvedAudioUrl: tts.audioUrl,
          audioDurationMs: tts.durationMs,
        }));

        if (mode === "video") {
          enqueueClipRender(
            scene,
            imgAsset.url,
            tts.audioUrl,
            subtitlesEnabled,
            signal
          );
        } else {
          setImageStates((prev) => ({
            ...prev,
            [scene.sceneNumber]: "loaded",
          }));
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setImageStates((prev) => ({ ...prev, [scene.sceneNumber]: "error" }));
      }
    },
    [updateScene, enqueueClipRender]
  );

  const runStoryMediaPipeline = useCallback(
    async (
      generated: GeneratedStoryResponse,
      voice: string,
      subtitlesEnabled: boolean
    ) => {
      pipelineAbortRef.current?.abort();
      const controller = new AbortController();
      pipelineAbortRef.current = controller;

      // Resolve Scene 1 first so the player displays it right away, then Scenes 2-4
      const [firstScene, ...restScenes] = generated.scenes;
      if (firstScene) {
        await resolveSingleScenePipeline(
          firstScene,
          generated.style,
          generated.outputMode,
          voice,
          subtitlesEnabled,
          controller.signal
        );
      }

      if (controller.signal.aborted || restScenes.length === 0) return;

      await Promise.all(
        restScenes.map((scene) =>
          resolveSingleScenePipeline(
            scene,
            generated.style,
            generated.outputMode,
            voice,
            subtitlesEnabled,
            controller.signal
          )
        )
      );
    },
    [resolveSingleScenePipeline]
  );

  const handleResetToHome = useCallback(() => {
    stopPlayback();
    pipelineAbortRef.current?.abort();
    exportAbortRef.current?.abort();
    revokeAllCreatedBlobs();
    setExportProgress({ active: false, percent: 0, stage: "" });
    setStory(null);
    setActiveSceneIndex(0);
    setHasCompletedPlayback(false);
    setImageStates({});
    setErrorMessage(null);
  }, [stopPlayback, revokeAllCreatedBlobs]);

  const handleSelectStarter = useCallback((starter: StarterPrompt) => {
    setPrompt(starter.prompt);
    setStyle(starter.style);
    setErrorMessage(null);
  }, []);

  const handleGenerate = useCallback(async () => {
    const trimmed = prompt.trim();
    if (trimmed.length < 3 || isGenerating) return;

    stopPlayback();
    pipelineAbortRef.current?.abort();
    revokeAllCreatedBlobs();
    setErrorMessage(null);
    setIsGenerating(true);

    try {
      const res = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: trimmed, style, outputMode }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(
          typeof data?.error === "string"
            ? data.error
            : "Failed to generate animated story."
        );
      }

      const generated = data as GeneratedStoryResponse;
      const initialStates: Record<number, ImageLoadState> = {};
      for (const scene of generated.scenes) {
        initialStates[scene.sceneNumber] = "loading";
      }

      setImageStates(initialStates);
      setStory(generated);
      setActiveSceneIndex(0);
      setHasCompletedPlayback(false);
      setIsPlaying(false);

      void runStoryMediaPipeline(generated, selectedVoice, showSubtitles);
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Something went wrong while generating your video."
      );
    } finally {
      setIsGenerating(false);
    }
  }, [
    prompt,
    style,
    outputMode,
    selectedVoice,
    showSubtitles,
    isGenerating,
    stopPlayback,
    revokeAllCreatedBlobs,
    runStoryMediaPipeline,
  ]);

  const handleVoiceChange = useCallback(
    async (voiceId: string) => {
      setSelectedVoice(voiceId);
      if (!story) return;

      const controller = pipelineAbortRef.current ?? new AbortController();
      await Promise.all(
        story.scenes.map(async (scene) => {
          const tts = await fetchNaturalVoiceover(
            scene.narration,
            voiceId,
            controller.signal
          );
          if (tts.audioUrl) {
            updateScene(scene.sceneNumber, (curr) => ({
              ...curr,
              resolvedAudioUrl: tts.audioUrl,
              audioDurationMs: tts.durationMs,
            }));
          }
        })
      );
    },
    [story, updateScene]
  );

  const handleSelectScene = useCallback(
    (index: number) => {
      if (!story) return;
      const bounded = Math.max(0, Math.min(story.scenes.length - 1, index));
      setActiveSceneIndex(bounded);
      setHasCompletedPlayback(false);
    },
    [story]
  );

  const handlePlayingChange = useCallback(
    (nextPlaying: boolean) => {
      if (!story) return;
      if (nextPlaying) {
        if (hasCompletedPlayback) {
          setActiveSceneIndex(0);
        }
        setHasCompletedPlayback(false);
        setIsPlaying(true);
      } else {
        setIsPlaying(false);
        if (activeSceneIndex === story.scenes.length - 1) {
          setHasCompletedPlayback(true);
        }
      }
    },
    [story, hasCompletedPlayback, activeSceneIndex]
  );

  const handleTogglePlayPause = useCallback(() => {
    if (!story) return;
    if (isPlaying) {
      stopPlayback();
    } else {
      if (hasCompletedPlayback) {
        setActiveSceneIndex(0);
      }
      setHasCompletedPlayback(false);
      setIsPlaying(true);
    }
  }, [story, isPlaying, hasCompletedPlayback, stopPlayback]);

  const handleImageLoad = useCallback((sceneNumber: number) => {
    setImageStates((prev) => ({ ...prev, [sceneNumber]: "loaded" }));
  }, []);

  const handleImageError = useCallback((sceneNumber: number) => {
    setImageStates((prev) => ({ ...prev, [sceneNumber]: "error" }));
  }, []);

  const handleUpdateNarration = useCallback(
    (sceneNumber: number, narration: string) => {
      updateScene(sceneNumber, (scene) => ({ ...scene, narration }));
    },
    [updateScene]
  );

  const handleUpdateImagePrompt = useCallback(
    (sceneNumber: number, imagePrompt: string) => {
      updateScene(sceneNumber, (scene) => ({ ...scene, imagePrompt }));
    },
    [updateScene]
  );

  const handleRegenerateScene = useCallback(
    (sceneNumber: number) => {
      if (!story) return;
      const targetScene = story.scenes.find(
        (s) => s.sceneNumber === sceneNumber
      );
      if (!targetScene) return;

      const nextSeed = createRandomSeed();
      const nextImageUrl = buildPollinationsImageUrl(
        targetScene.imagePrompt,
        nextSeed
      );

      setImageStates((prev) => ({ ...prev, [sceneNumber]: "loading" }));
      updateScene(sceneNumber, (scene) => ({
        ...scene,
        seed: nextSeed,
        imageUrl: nextImageUrl,
        resolvedImageUrl: undefined,
        resolvedVideoUrl: undefined,
      }));

      const signal =
        pipelineAbortRef.current?.signal ?? new AbortController().signal;
      void resolveSingleScenePipeline(
        {
          ...targetScene,
          seed: nextSeed,
          imageUrl: nextImageUrl,
          resolvedImageUrl: undefined,
          resolvedVideoUrl: undefined,
        },
        story.style,
        story.outputMode,
        selectedVoice,
        showSubtitles,
        signal
      );
    },
    [
      story,
      selectedVoice,
      showSubtitles,
      updateScene,
      resolveSingleScenePipeline,
    ]
  );

  const handleDownloadSceneClip = useCallback(
    async (sceneNumber: number) => {
      if (!story) return;
      const scene = story.scenes.find((s) => s.sceneNumber === sceneNumber);
      if (!scene) return;

      const safeTitle =
        story.title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "") || "mindherbs";

      if (story.outputMode === "video" && scene.resolvedVideoUrl) {
        const res = await fetch(scene.resolvedVideoUrl);
        const blob = await res.blob();
        const ext = blob.type.includes("mp4") ? "mp4" : "webm";
        triggerBlobDownload(blob, `${safeTitle}-scene-${sceneNumber}.${ext}`);
        return;
      }

      if (scene.resolvedImageUrl) {
        const res = await fetch(scene.resolvedImageUrl);
        const blob = await res.blob();
        const ext = blob.type.includes("png")
          ? "png"
          : blob.type.includes("webp")
            ? "webp"
            : "jpg";
        triggerBlobDownload(blob, `${safeTitle}-scene-${sceneNumber}.${ext}`);
      }
    },
    [story]
  );

  const loadedCount = story
    ? story.scenes.filter((s) => imageStates[s.sceneNumber] === "loaded").length
    : 0;
  const anySceneLoading = story
    ? story.scenes.some((s) => imageStates[s.sceneNumber] === "loading")
    : false;
  const allScenesLoaded = Boolean(story) && loadedCount === story?.scenes.length;

  const handleDownloadVideo = useCallback(async () => {
    if (!story) return;

    if (exportProgress.active) {
      exportAbortRef.current?.abort();
      setExportProgress({ active: false, percent: 0, stage: "" });
      return;
    }

    if (!allScenesLoaded) {
      setErrorMessage(
        anySceneLoading
          ? `Rendering scenes (${loadedCount} of ${story.scenes.length} ready). Please wait a moment before downloading.`
          : "One or more scenes failed to render. Please click Regenerate on that scene before downloading."
      );
      return;
    }

    stopPlayback();
    setErrorMessage(null);
    const abortController = new AbortController();
    exportAbortRef.current = abortController;

    setExportProgress({
      active: true,
      percent: 2,
      stage: "Preparing video & voiceover mixer...",
    });

    try {
      const result = await exportAnimatedVideo({
        title: story.title,
        scenes: story.scenes,
        showSubtitles,
        isAnimatedMode: story.outputMode === "video",
        signal: abortController.signal,
        onProgress: (percent, stage) => {
          setExportProgress({ active: true, percent, stage });
        },
      });

      triggerBlobDownload(result.blob, result.filename);
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Unable to export video. Please verify all scenes have loaded."
      );
    } finally {
      setExportProgress({ active: false, percent: 0, stage: "" });
      exportAbortRef.current = null;
    }
  }, [
    story,
    showSubtitles,
    exportProgress.active,
    allScenesLoaded,
    anySceneLoading,
    loadedCount,
    stopPlayback,
  ]);

  const isStudioMode = Boolean(story) && !isGenerating;

  return (
    <div className="flex min-h-dvh flex-col bg-[#131314] text-[#E3E3E3]">
      <Header
        activeStyle={story?.style ?? style}
        outputMode={story?.outputMode ?? outputMode}
        isStudioView={isStudioMode}
        onResetHome={story ? handleResetToHome : undefined}
      />

      <main className="flex flex-1 flex-col">
        {errorMessage && (
          <div className="mx-auto mt-4 w-full max-w-3xl px-4">
            <div
              role="alert"
              className="flex items-start justify-between gap-3 rounded-2xl border border-red-400/25 bg-red-950/30 px-4 py-3 text-xs text-red-200 sm:text-sm"
            >
              <div className="flex min-w-0 items-start gap-2.5">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                <span className="break-words">{errorMessage}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                aria-label="Dismiss error"
                className="shrink-0 rounded-full p-1 text-red-300 transition-colors hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {!story && !isGenerating && (
          <div className="flex flex-1 flex-col items-center justify-between py-8 sm:py-12">
            <div className="flex w-full flex-1 items-center justify-center py-6">
              <HeroEmptyState onSelectStarter={handleSelectStarter} />
            </div>

            <div className="sticky bottom-4 z-20 w-full px-4 pt-4">
              <PromptBar
                prompt={prompt}
                onPromptChange={setPrompt}
                style={style}
                onStyleChange={setStyle}
                outputMode={outputMode}
                onOutputModeChange={setOutputMode}
                onSubmit={handleGenerate}
                isGenerating={isGenerating}
                dropdownDirection="up"
              />
            </div>
          </div>
        )}

        {isGenerating && <StudioSkeleton prompt={prompt} style={style} />}

        {isStudioMode && story && (
          <div className="animate-fade-slide-up mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
            <CinemaPlayer
              title={story.title}
              outputMode={story.outputMode}
              scenes={story.scenes}
              activeSceneIndex={activeSceneIndex}
              onSelectScene={handleSelectScene}
              isPlaying={isPlaying}
              onPlayingChange={handlePlayingChange}
              showSubtitles={showSubtitles}
              onToggleSubtitles={() => setShowSubtitles((prev) => !prev)}
              selectedVoice={selectedVoice}
              onVoiceChange={handleVoiceChange}
              imageStates={imageStates}
              onImageLoad={handleImageLoad}
              onImageError={handleImageError}
              onRetrySceneImage={handleRegenerateScene}
            />

            {/* Clean Pill Action Bar */}
            <div className="mx-auto mt-5 flex max-w-4xl flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={handleTogglePlayPause}
                className="inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-[#4285F4] via-[#9B72CB] to-[#10B981] px-5 py-2.5 text-xs font-semibold text-white shadow-lg shadow-[#4285F4]/20 transition-all hover:brightness-110 active:scale-[0.98] sm:text-sm"
              >
                {isPlaying ? (
                  <>
                    <Pause className="h-4 w-4 fill-current" />
                    <span>Pause Animation</span>
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4 fill-current" />
                    <span>Play Full Animation</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleDownloadVideo}
                className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#1E1F20] px-5 py-2.5 text-xs font-medium text-[#E3E3E3] transition-colors hover:border-white/20 hover:bg-[#282A2C] active:scale-[0.98] sm:text-sm"
              >
                {exportProgress.active ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin text-[#4285F4]" />
                    <span>
                      Exporting {exportProgress.percent}% (Click to cancel)
                    </span>
                  </>
                ) : anySceneLoading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin text-[#9B72CB]" />
                    <span>
                      {story.outputMode === "video"
                        ? `Animating clips (${loadedCount}/${story.scenes.length})`
                        : `Rendering visuals (${loadedCount}/${story.scenes.length})`}
                    </span>
                  </>
                ) : (
                  <>
                    <Download className="h-4 w-4 text-[#10B981]" />
                    <span>Download Full Video</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleResetToHome}
                className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#1E1F20] px-5 py-2.5 text-xs font-medium text-[#C4C7C5] transition-colors hover:border-white/20 hover:bg-[#282A2C] hover:text-white active:scale-[0.98] sm:text-sm"
              >
                <Plus className="h-4 w-4" />
                <span>New Story</span>
              </button>
            </div>

            {exportProgress.active && (
              <div className="mx-auto mt-3 max-w-md rounded-xl border border-white/10 bg-[#1E1F20] px-4 py-2.5">
                <div className="mb-1.5 flex items-center justify-between text-[11px] text-[#C4C7C5]">
                  <span>{exportProgress.stage}</span>
                  <span>{exportProgress.percent}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#4285F4] via-[#9B72CB] to-[#10B981] transition-all duration-200"
                    style={{ width: `${exportProgress.percent}%` }}
                  />
                </div>
              </div>
            )}

            <StoryboardGrid
              outputMode={story.outputMode}
              scenes={story.scenes}
              activeSceneIndex={activeSceneIndex}
              imageStates={imageStates}
              onSelectScene={handleSelectScene}
              onUpdateNarration={handleUpdateNarration}
              onUpdateImagePrompt={handleUpdateImagePrompt}
              onRegenerateScene={handleRegenerateScene}
              onDownloadSceneClip={handleDownloadSceneClip}
            />
          </div>
        )}
      </main>

      <Footer />
    </div>
  );
}
