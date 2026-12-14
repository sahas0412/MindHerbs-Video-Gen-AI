"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Download,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  X,
} from "lucide-react";
import {
  GEMINI_VOICES,
  GHIBLI_STYLE_PROMPT,
  type AspectRatio,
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
import { CosmicBackground } from "@/components/CosmicBackground";

type ImageLoadState = "loading" | "loaded" | "error";

async function measureAudioDurationMs(
  audioUrl: string
): Promise<number | undefined> {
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
      fallbackToBrowserTTS?: boolean;
      audioDataUrl?: string;
    };
    if (!data.fallbackToBrowserTTS && data.status === "ok" && data.audioDataUrl) {
      const durationMs = await measureAudioDurationMs(data.audioDataUrl);
      return { audioUrl: data.audioDataUrl, durationMs };
    }
    return {};
  } catch {
    return {};
  }
}

async function resolveStreamedVideoUrl(
  videoUrl: string,
  signal: AbortSignal,
  createdBlobUrls: Set<string>
): Promise<string> {
  if (videoUrl.startsWith("data:")) return videoUrl;
  const res = await fetch(videoUrl, { signal });
  if (!res.ok) throw new Error("Video fetch failed");
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  createdBlobUrls.add(objUrl);
  return objUrl;
}

async function tryCloudGenerativeVideo(
  prompt: string,
  seed: number,
  aspectRatio: AspectRatio,
  signal: AbortSignal,
  createdBlobUrls: Set<string>,
  keyframeDataUrl?: string
): Promise<{ videoUrl?: string; provider?: string }> {
  try {
    const res = await fetch("/api/scene-video", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        keyframeDataUrl:
          keyframeDataUrl &&
          keyframeDataUrl.startsWith("data:image/") &&
          !keyframeDataUrl.startsWith("data:image/svg")
            ? keyframeDataUrl
            : undefined,
        prompt,
        seed,
        aspectRatio,
      }),
      signal,
    });
    if (!res.ok) return {};

    let data = (await res.json()) as {
      status?: string;
      provider?: string;
      videoDataUrl?: string;
      videoUrl?: string;
      hfJob?: unknown;
      siliconRequestId?: string;
      interactionId?: string;
    };

    if (data.status === "done" && (data.videoDataUrl || data.videoUrl)) {
      const resolved = await resolveStreamedVideoUrl(
        data.videoDataUrl ?? data.videoUrl!,
        signal,
        createdBlobUrls
      );
      return { videoUrl: resolved, provider: data.provider };
    }

    // Hugging Face real video Spaces (LTX-2-TURBO / LTX-2-3 / LTX-Video-Distilled) SSE wait/failover loop
    for (let hop = 0; hop < 4 && data.status === "pending" && data.hfJob; hop++) {
      if (signal.aborted) return {};
      const qs = new URLSearchParams({ hfJob: JSON.stringify(data.hfJob) });
      const pollRes = await fetch(`/api/scene-video?${qs.toString()}`, {
        signal,
      });
      if (!pollRes.ok) return {};
      data = (await pollRes.json()) as typeof data;
      if (data.status === "done" && (data.videoDataUrl || data.videoUrl)) {
        const resolved = await resolveStreamedVideoUrl(
          data.videoDataUrl ?? data.videoUrl!,
          signal,
          createdBlobUrls
        );
        return { videoUrl: resolved, provider: data.provider };
      }
      if (data.status === "fallback_motion") return {};
    }

    // SiliconFlow async Wan2.1 polling
    if (data.status === "pending" && data.siliconRequestId) {
      for (let i = 0; i < 24; i++) {
        if (signal.aborted) return {};
        await new Promise((r) => setTimeout(r, 3000));
        const pollRes = await fetch(
          `/api/scene-video?siliconRequestId=${encodeURIComponent(data.siliconRequestId)}`,
          { signal }
        );
        if (!pollRes.ok) return {};
        const poll = (await pollRes.json()) as typeof data;
        if (poll.status === "done" && (poll.videoDataUrl || poll.videoUrl)) {
          const resolved = await resolveStreamedVideoUrl(
            poll.videoDataUrl ?? poll.videoUrl!,
            signal,
            createdBlobUrls
          );
          return { videoUrl: resolved, provider: poll.provider };
        }
        if (poll.status === "fallback_motion") return {};
      }
    }

    // Gemini Omni polling (when paid tier GEMINI_API_KEY is configured)
    if (data.status === "pending" && data.interactionId) {
      for (let i = 0; i < 20; i++) {
        if (signal.aborted) return {};
        await new Promise((r) => setTimeout(r, 3000));
        const pollRes = await fetch(
          `/api/scene-video?interactionId=${encodeURIComponent(data.interactionId)}`,
          { signal }
        );
        if (!pollRes.ok) return {};
        const poll = (await pollRes.json()) as typeof data;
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

async function resolveSceneKeyframe(
  scene: SceneItem,
  characterBible: string,
  characterSeed: number,
  aspectRatio: AspectRatio,
  signal: AbortSignal
): Promise<{ url: string; provider?: string }> {
  const startRes = await fetch("/api/scene-image", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      imageUrl: scene.imageUrl,
      prompt: scene.imagePrompt,
      characterBible,
      seed: characterSeed,
      aspectRatio,
    }),
    signal,
  });

  const startData = (await startRes.json()) as {
    status?: "done" | "pending";
    provider?: string;
    dataUrl?: string;
    jobId?: string;
  };

  if (startData.status === "done" && startData.dataUrl) {
    return { url: startData.dataUrl, provider: startData.provider };
  }

  if (startData.status === "pending" && startData.jobId) {
    const jobId = startData.jobId;
    for (let attempt = 0; attempt < 22; attempt++) {
      if (signal.aborted) {
        throw new DOMException("Cancelled", "AbortError");
      }

      await new Promise((resolve) => setTimeout(resolve, 2000));
      if (signal.aborted) {
        throw new DOMException("Cancelled", "AbortError");
      }

      const pollRes = await fetch(
        `/api/scene-image?jobId=${encodeURIComponent(jobId)}&aspectRatio=${aspectRatio}&seed=${characterSeed}&prompt=${encodeURIComponent(scene.imagePrompt.slice(0, 80))}`,
        { signal }
      );
      if (!pollRes.ok) continue;

      const pollData = (await pollRes.json()) as {
        status?: "done" | "pending";
        proxyUrl?: string;
        dataUrl?: string;
      };

      if (pollData.status === "done") {
        if (pollData.dataUrl) {
          return { url: pollData.dataUrl, provider: startData.provider };
        }
        if (pollData.proxyUrl) {
          const imgRes = await fetch(pollData.proxyUrl, { signal });
          if (imgRes.ok) {
            const blob = await imgRes.blob();
            return {
              url: URL.createObjectURL(blob),
              provider: startData.provider,
            };
          }
        }
      }
    }
  }

  // Guaranteed Studio Ghibli atmospheric keyframe fallback — never show a broken frame
  const fallbackRes = await fetch(
    `/api/scene-image?fallback=1&aspectRatio=${aspectRatio}&seed=${characterSeed}&prompt=${encodeURIComponent(scene.imagePrompt.slice(0, 80))}`,
    { signal }
  );
  const fallbackData = (await fallbackRes.json()) as { dataUrl?: string };
  if (fallbackData.dataUrl) {
    return { url: fallbackData.dataUrl, provider: "ghibli-fallback" };
  }

  throw new Error("Keyframe unavailable");
}

export function VideoStudio() {
  const [prompt, setPrompt] = useState("");
  const [outputMode, setOutputMode] = useState<OutputMode>("video");
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>("16:9");
  const [selectedVoice, setSelectedVoice] = useState<string>(
    GEMINI_VOICES[0].id
  );
  const [showSubtitles, setShowSubtitles] = useState(true);

  const [isGenerating, setIsGenerating] = useState(false);
  const [validationAlert, setValidationAlert] = useState<string | null>(null);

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
      ratio: AspectRatio,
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
            aspectRatio: ratio,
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
          setImageStates((prev) => ({ ...prev, [scene.sceneNumber]: "loaded" }));
        }
      });
    },
    [updateScene]
  );

  const resolveTwoStepScenePipeline = useCallback(
    async (
      scene: SceneItem,
      characterBible: string,
      characterSeed: number,
      mode: OutputMode,
      ratio: AspectRatio,
      voice: string,
      subtitlesEnabled: boolean,
      signal: AbortSignal
    ) => {
      try {
        if (mode === "images") {
          const imgAsset = await resolveSceneKeyframe(
            scene,
            characterBible,
            characterSeed,
            ratio,
            signal
          );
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
          }));
          setImageStates((prev) => ({
            ...prev,
            [scene.sceneNumber]: "loaded",
          }));
          return;
        }

        // Animated Video Mode: start voiceover + generate REAL AI animated video directly first!
        const ttsPromise = fetchNaturalVoiceover(scene.narration, voice, signal);
        const cloudVid = await tryCloudGenerativeVideo(
          scene.imagePrompt,
          scene.seed || characterSeed,
          ratio,
          signal,
          createdBlobUrlsRef.current
        );
        if (signal.aborted) return;

        const tts = await ttsPromise;
        if (signal.aborted) return;

        if (cloudVid.videoUrl) {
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
          setIsPlaying(true);
          return;
        }

        // Cloud video quota unavailable -> fetch crisp Ghibli keyframe and synthesize smooth animated motion
        const imgAsset = await resolveSceneKeyframe(
          scene,
          characterBible,
          characterSeed,
          ratio,
          signal
        );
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

        enqueueClipRender(
          scene,
          imgAsset.url,
          ratio,
          tts.audioUrl,
          subtitlesEnabled,
          signal
        );
        setIsPlaying(true);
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

      const [firstScene, ...restScenes] = generated.scenes;
      if (firstScene) {
        await resolveTwoStepScenePipeline(
          firstScene,
          generated.characterBible,
          generated.characterSeed,
          generated.outputMode,
          generated.aspectRatio,
          voice,
          subtitlesEnabled,
          controller.signal
        );
      }

      if (controller.signal.aborted || restScenes.length === 0) return;

      await Promise.all(
        restScenes.map(async (scene, idx) => {
          if (idx > 0) {
            await new Promise((r) => setTimeout(r, idx * 800));
            if (controller.signal.aborted) return;
          }
          await resolveTwoStepScenePipeline(
            scene,
            generated.characterBible,
            generated.characterSeed,
            generated.outputMode,
            generated.aspectRatio,
            voice,
            subtitlesEnabled,
            controller.signal
          );
        })
      );
    },
    [resolveTwoStepScenePipeline]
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
    setValidationAlert(null);
  }, [stopPlayback, revokeAllCreatedBlobs]);

  const handleSelectStarter = useCallback((starter: StarterPrompt) => {
    setPrompt(starter.prompt);
    setValidationAlert(null);
  }, []);

  const handleGenerate = useCallback(async () => {
    const trimmed = prompt.trim();
    if (trimmed.length < 3) {
      setValidationAlert("Please enter a story idea of at least 3 characters.");
      return;
    }
    if (isGenerating) return;

    stopPlayback();
    pipelineAbortRef.current?.abort();
    revokeAllCreatedBlobs();
    setValidationAlert(null);
    setIsGenerating(true);

    try {
      const res = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: trimmed,
          outputMode,
          aspectRatio,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setValidationAlert(
          typeof data?.error === "string"
            ? data.error
            : "Please enter a valid story prompt."
        );
        return;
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
    } finally {
      setIsGenerating(false);
    }
  }, [
    prompt,
    outputMode,
    aspectRatio,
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

  const handleUpdateCharacterBible = useCallback((nextBible: string) => {
    setStory((prev) => (prev ? { ...prev, characterBible: nextBible } : prev));
  }, []);

  const handleApplyCharacterBibleToAll = useCallback(() => {
    setStory((prev) => {
      if (!prev) return prev;
      const cleanBible = prev.characterBible.replace(/\s+/g, " ").trim();
      return {
        ...prev,
        scenes: prev.scenes.map((scene) => {
          const idx = scene.imagePrompt.indexOf(",");
          const actionTail =
            idx !== -1
              ? scene.imagePrompt.slice(idx + 1).trim()
              : GHIBLI_STYLE_PROMPT;
          const updatedPrompt = `${cleanBible}, ${actionTail}`.slice(0, 440);
          return {
            ...scene,
            imagePrompt: updatedPrompt,
            seed: prev.characterSeed,
            imageUrl: buildPollinationsImageUrl(
              updatedPrompt,
              prev.characterSeed,
              prev.aspectRatio
            ),
          };
        }),
      };
    });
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

      const isSingle = story.scenes.length === 1;
      const nextSeed = isSingle ? createRandomSeed() : story.characterSeed;
      const cleanBible = story.characterBible.replace(/\s+/g, " ").trim();
      const lockedPrompt = targetScene.imagePrompt
        .toLowerCase()
        .includes(cleanBible.slice(0, 20).toLowerCase())
        ? targetScene.imagePrompt
        : `${cleanBible}, ${targetScene.imagePrompt}`.slice(0, 520);

      const nextImageUrl = buildPollinationsImageUrl(
        lockedPrompt,
        nextSeed,
        story.aspectRatio
      );

      stopPlayback();
      setImageStates((prev) => ({ ...prev, [sceneNumber]: "loading" }));
      if (isSingle) {
        setStory((prev) =>
          prev
            ? {
                ...prev,
                characterSeed: nextSeed,
                scenes: prev.scenes.map((scene) =>
                  scene.sceneNumber === sceneNumber
                    ? {
                        ...scene,
                        seed: nextSeed,
                        imagePrompt: lockedPrompt,
                        imageUrl: nextImageUrl,
                        resolvedImageUrl: undefined,
                        resolvedVideoUrl: undefined,
                      }
                    : scene
                ),
              }
            : prev
        );
      } else {
        updateScene(sceneNumber, (scene) => ({
          ...scene,
          seed: nextSeed,
          imagePrompt: lockedPrompt,
          imageUrl: nextImageUrl,
          resolvedImageUrl: undefined,
          resolvedVideoUrl: undefined,
        }));
      }

      const signal =
        pipelineAbortRef.current?.signal ?? new AbortController().signal;
      void resolveTwoStepScenePipeline(
        {
          ...targetScene,
          seed: nextSeed,
          imagePrompt: lockedPrompt,
          imageUrl: nextImageUrl,
          resolvedImageUrl: undefined,
          resolvedVideoUrl: undefined,
        },
        story.characterBible,
        nextSeed,
        story.outputMode,
        story.aspectRatio,
        selectedVoice,
        showSubtitles,
        signal
      );
    },
    [
      story,
      selectedVoice,
      showSubtitles,
      stopPlayback,
      updateScene,
      resolveTwoStepScenePipeline,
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
            : blob.type.includes("svg")
              ? "svg"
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
      setValidationAlert(
        `Rendering scenes (${loadedCount} of ${story.scenes.length} ready). Please wait a moment before downloading.`
      );
      return;
    }

    if (story.outputMode === "images") {
      await handleDownloadSceneClip(story.scenes[0]?.sceneNumber ?? 1);
      return;
    }

    const primary = story.scenes[0];
    if (
      story.scenes.length === 1 &&
      primary?.resolvedVideoUrl &&
      primary.videoSource !== "motion-2.5d" &&
      !showSubtitles &&
      !primary.resolvedAudioUrl
    ) {
      await handleDownloadSceneClip(primary.sceneNumber);
      return;
    }

    stopPlayback();
    setValidationAlert(null);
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
        aspectRatio: story.aspectRatio,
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
      setValidationAlert("Unable to finalize video export in this browser.");
    } finally {
      setExportProgress({ active: false, percent: 0, stage: "" });
      exportAbortRef.current = null;
    }
  }, [
    story,
    showSubtitles,
    exportProgress.active,
    allScenesLoaded,
    loadedCount,
    handleDownloadSceneClip,
    stopPlayback,
  ]);

  const isStudioMode = Boolean(story) && !isGenerating;

  return (
    <div className="relative flex min-h-dvh w-full max-w-full flex-col overflow-x-clip text-[#E3E3E3]">
      <CosmicBackground />

      <Header
        outputMode={story?.outputMode ?? outputMode}
        aspectRatio={story?.aspectRatio ?? aspectRatio}
        isStudioView={isStudioMode}
        onResetHome={story ? handleResetToHome : undefined}
      />

      <main className="relative z-10 flex w-full min-w-0 flex-1 flex-col">
        {validationAlert && (
          <div className="mx-auto mt-4 w-full max-w-3xl px-4">
            <div
              role="alert"
              className="flex items-start justify-between gap-3 rounded-2xl border border-white/15 bg-[#1E1F20] px-4 py-3 text-xs text-[#E3E3E3] sm:text-sm"
            >
              <div className="flex min-w-0 items-start gap-2.5">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#4285F4]" />
                <span className="break-words">{validationAlert}</span>
              </div>
              <button
                type="button"
                onClick={() => setValidationAlert(null)}
                aria-label="Dismiss notice"
                className="shrink-0 rounded-full p-1 text-[#9AA0A6] transition-colors hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {!story && !isGenerating && (
          <div className="flex w-full min-w-0 flex-1 flex-col items-center justify-center px-3 py-5 sm:px-6 sm:py-10">
            <HeroEmptyState onSelectStarter={handleSelectStarter}>
              <PromptBar
                prompt={prompt}
                onPromptChange={setPrompt}
                outputMode={outputMode}
                onOutputModeChange={setOutputMode}
                aspectRatio={aspectRatio}
                onAspectRatioChange={setAspectRatio}
                onSubmit={handleGenerate}
                isGenerating={isGenerating}
              />
            </HeroEmptyState>
          </div>
        )}

        {isGenerating && (
          <StudioSkeleton prompt={prompt} aspectRatio={aspectRatio} />
        )}

        {isStudioMode && story && (
          <div className="animate-fade-slide-up mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
            <CinemaPlayer
              title={story.title}
              outputMode={story.outputMode}
              aspectRatio={story.aspectRatio}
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
              {story.outputMode === "video" ? (
                <>
                  <button
                    type="button"
                    onClick={handleTogglePlayPause}
                    className="inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-[#4285F4] via-[#9B72CB] to-[#10B981] px-5 py-2.5 text-xs font-semibold text-white shadow-lg shadow-[#4285F4]/20 transition-all hover:brightness-110 active:scale-[0.98] sm:text-sm"
                  >
                    {isPlaying ? (
                      <>
                        <Pause className="h-4 w-4 fill-current" />
                        <span>Pause Video</span>
                      </>
                    ) : (
                      <>
                        <Play className="h-4 w-4 fill-current" />
                        <span>Play Video</span>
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
                        <span>Animating AI video...</span>
                      </>
                    ) : (
                      <>
                        <Download className="h-4 w-4 text-[#10B981]" />
                        <span>Download Video</span>
                      </>
                    )}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={anySceneLoading}
                    onClick={() =>
                      handleRegenerateScene(story.scenes[0]?.sceneNumber ?? 1)
                    }
                    className="inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-[#4285F4] via-[#9B72CB] to-[#10B981] px-5 py-2.5 text-xs font-semibold text-white shadow-lg shadow-[#4285F4]/20 transition-all hover:brightness-110 active:scale-[0.98] disabled:opacity-60 sm:text-sm"
                  >
                    <RefreshCw
                      className={`h-4 w-4 ${anySceneLoading ? "animate-spin" : ""}`}
                    />
                    <span>
                      {anySceneLoading ? "Rendering Photo..." : "Regenerate Photo"}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={anySceneLoading}
                    onClick={handleDownloadVideo}
                    className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#1E1F20] px-5 py-2.5 text-xs font-medium text-[#E3E3E3] transition-colors hover:border-white/20 hover:bg-[#282A2C] active:scale-[0.98] disabled:opacity-50 sm:text-sm"
                  >
                    <Download className="h-4 w-4 text-[#10B981]" />
                    <span>Download Photo</span>
                  </button>
                </>
              )}

              {story.outputMode === "video" && (
                <button
                  type="button"
                  disabled={anySceneLoading}
                  onClick={() =>
                    handleRegenerateScene(story.scenes[0]?.sceneNumber ?? 1)
                  }
                  className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#1E1F20] px-4 py-2.5 text-xs font-medium text-[#E3E3E3] transition-colors hover:border-white/20 hover:bg-[#282A2C] active:scale-[0.98] disabled:opacity-50 sm:text-sm"
                >
                  <RefreshCw
                    className={`h-4 w-4 text-[#9B72CB] ${
                      anySceneLoading ? "animate-spin" : ""
                    }`}
                  />
                  <span>Regenerate</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleResetToHome}
                className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#1E1F20] px-5 py-2.5 text-xs font-medium text-[#C4C7C5] transition-colors hover:border-white/20 hover:bg-[#282A2C] hover:text-white active:scale-[0.98] sm:text-sm"
              >
                <Plus className="h-4 w-4" />
                <span>New Prompt</span>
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
              aspectRatio={story.aspectRatio}
              characterBible={story.characterBible}
              characterSeed={story.characterSeed}
              onUpdateCharacterBible={handleUpdateCharacterBible}
              onApplyCharacterBibleToAll={handleApplyCharacterBibleToAll}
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
