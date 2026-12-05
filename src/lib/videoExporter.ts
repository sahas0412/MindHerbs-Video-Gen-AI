import {
  getAspectDimensions,
  type AspectRatio,
  type SceneItem,
} from "@/lib/types";
import {
  decodeAudioBufferFromUrl,
  estimateSceneDurationMs,
  loadImageElement,
  selectVideoMimeType,
} from "@/lib/clipAnimator";
import {
  createAtmosphericParticles,
  drawAtmosphericEffect,
  drawCoverKenBurnsFrame,
  drawStyledSubtitleOverlay,
} from "@/lib/particles";

export { estimateSceneDurationMs };

export interface ExportVideoOptions {
  title: string;
  scenes: SceneItem[];
  aspectRatio: AspectRatio;
  showSubtitles: boolean;
  isAnimatedMode: boolean;
  onProgress?: (percent: number, stage: string) => void;
  signal?: AbortSignal;
}

export interface ExportVideoResult {
  blob: Blob;
  filename: string;
  mimeType: string;
}

async function loadCloudVideoElement(
  src: string
): Promise<HTMLVideoElement | null> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.loop = true;
    video.preload = "auto";
    if (!src.startsWith("data:") && !src.startsWith("blob:")) {
      video.crossOrigin = "anonymous";
    }
    video.oncanplay = () => resolve(video);
    video.onerror = () => resolve(null);
    video.src = src;
  });
}

export async function exportAnimatedVideo({
  title,
  scenes,
  aspectRatio,
  showSubtitles,
  isAnimatedMode,
  onProgress,
  signal,
}: ExportVideoOptions): Promise<ExportVideoResult> {
  if (scenes.length === 0) {
    throw new Error("No scenes available to export.");
  }

  onProgress?.(4, "Loading scene visuals & audio...");

  const loadedImages: Array<HTMLImageElement | null> = [];
  const loadedCloudVideos: Array<HTMLVideoElement | null> = [];

  for (let i = 0; i < scenes.length; i++) {
    if (signal?.aborted) {
      throw new DOMException("Export cancelled", "AbortError");
    }

    const scene = scenes[i];
    const isGenerativeVideo =
      Boolean(scene.resolvedVideoUrl) &&
      scene.videoSource !== "motion-2.5d";

    if (isGenerativeVideo && scene.resolvedVideoUrl) {
      const vid = await loadCloudVideoElement(scene.resolvedVideoUrl);
      loadedCloudVideos.push(vid);
      loadedImages.push(
        vid
          ? null
          : await loadImageElement(scene.resolvedImageUrl || scene.imageUrl)
      );
    } else {
      loadedCloudVideos.push(null);
      const imgSrc = scene.resolvedImageUrl || scene.imageUrl;
      loadedImages.push(await loadImageElement(imgSrc));
    }

    onProgress?.(
      5 + Math.round(((i + 1) / scenes.length) * 14),
      `Loaded scene ${i + 1} of ${scenes.length}...`
    );
  }

  // Decode Gemini 3.8 TTS WAV audio tracks when available so exported video includes voiceover
  let audioCtx: AudioContext | null = null;
  let audioDest: MediaStreamAudioDestinationNode | null = null;
  const decodedAudioBuffers: Array<AudioBuffer | null> = [];

  if (
    scenes.some((s) => Boolean(s.resolvedAudioUrl)) &&
    typeof AudioContext !== "undefined"
  ) {
    try {
      audioCtx = new AudioContext();
      for (const scene of scenes) {
        if (scene.resolvedAudioUrl) {
          decodedAudioBuffers.push(
            await decodeAudioBufferFromUrl(audioCtx, scene.resolvedAudioUrl)
          );
        } else {
          decodedAudioBuffers.push(null);
        }
      }
      if (decodedAudioBuffers.some(Boolean)) {
        audioDest = audioCtx.createMediaStreamDestination();
      }
    } catch {
      audioCtx = null;
      audioDest = null;
    }
  }

  const { width, height } = getAspectDimensions(aspectRatio);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");

  if (!ctx) {
    throw new Error("Unable to initialize 2D canvas context.");
  }

  const videoStream = canvas.captureStream(30);
  const hasAudioTrack = Boolean(
    audioDest && audioDest.stream.getAudioTracks().length > 0
  );
  const combinedStream = hasAudioTrack
    ? new MediaStream([
        ...videoStream.getVideoTracks(),
        ...audioDest!.stream.getAudioTracks(),
      ])
    : videoStream;

  const mimeType = selectVideoMimeType(hasAudioTrack);
  const recorder = mimeType
    ? new MediaRecorder(combinedStream, {
        mimeType,
        videoBitsPerSecond: 4_500_000,
      })
    : new MediaRecorder(combinedStream);

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) {
      chunks.push(event.data);
    }
  };

  const sceneDurations = scenes.map((s, idx) => {
    const buf = decodedAudioBuffers[idx];
    if (buf) {
      return Math.max(3_800, Math.round(buf.duration * 1000 + 450));
    }
    return s.audioDurationMs ?? estimateSceneDurationMs(s.narration);
  });

  const totalDuration = sceneDurations.reduce((acc, ms) => acc + ms, 0);
  const crossfadeMs = 450;

  const sceneRanges = sceneDurations.reduce<
    Array<{ start: number; end: number; duration: number }>
  >((acc, dur) => {
    const start = acc.length === 0 ? 0 : acc[acc.length - 1].end;
    acc.push({ start, end: start + dur, duration: dur });
    return acc;
  }, []);

  const particleSets = scenes.map((s) =>
    createAtmosphericParticles(s.motionEffect, s.seed, width, height)
  );

  return await new Promise<ExportVideoResult>((resolve, reject) => {
    let rafId = 0;
    let settled = false;
    const scheduledSources: AudioBufferSourceNode[] = [];

    const cleanup = () => {
      cancelAnimationFrame(rafId);
      scheduledSources.forEach((src) => {
        try {
          src.stop();
        } catch {
          // ignore
        }
      });
      loadedCloudVideos.forEach((v) => v?.pause());
      combinedStream.getTracks().forEach((track) => track.stop());
      if (audioCtx && audioCtx.state !== "closed") {
        void audioCtx.close().catch(() => {});
      }
    };

    const handleAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // ignore
        }
      }
      reject(new DOMException("Export cancelled", "AbortError"));
    };

    signal?.addEventListener("abort", handleAbort, { once: true });

    recorder.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("MediaRecorder encountered an error during export."));
    };

    recorder.onstop = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const outputMime = recorder.mimeType || mimeType || "video/webm";
      const ext = outputMime.includes("mp4") ? "mp4" : "webm";
      const safeSlug =
        title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "") || "mindherbs-story";
      const blob = new Blob(chunks, { type: outputMime });
      resolve({
        blob,
        filename: `${safeSlug}.${ext}`,
        mimeType: outputMime,
      });
    };

    // Schedule each scene's natural Gemini voiceover audio accurately on the AudioContext timeline
    if (audioCtx && audioDest) {
      if (audioCtx.state === "suspended") {
        void audioCtx.resume().catch(() => {});
      }
      const baseTime = audioCtx.currentTime + 0.1;
      decodedAudioBuffers.forEach((buf, idx) => {
        if (!buf || !audioCtx || !audioDest) return;
        const src = audioCtx.createBufferSource();
        src.buffer = buf;
        src.connect(audioDest);
        src.start(baseTime + sceneRanges[idx].start / 1000);
        scheduledSources.push(src);
      });
    }

    const startedVideoIndices = new Set<number>();
    const startTime = performance.now();
    recorder.start(250);

    const drawSceneVisual = (
      idx: number,
      progress: number,
      alpha: number,
      elapsedSec: number
    ) => {
      const vid = loadedCloudVideos[idx];
      if (vid) {
        if (!startedVideoIndices.has(idx)) {
          startedVideoIndices.add(idx);
          vid.currentTime = 0;
          void vid.play().catch(() => {});
        }
        ctx.save();
        ctx.globalAlpha = alpha;
        const vidRatio = (vid.videoWidth || width) / Math.max(1, vid.videoHeight || height);
        const canvasRatio = width / height;
        let dw = width;
        let dh = height;
        if (vidRatio > canvasRatio) {
          dh = height;
          dw = height * vidRatio;
        } else {
          dw = width;
          dh = width / Math.max(0.01, vidRatio);
        }
        ctx.drawImage(vid, (width - dw) / 2, (height - dh) / 2, dw, dh);
        ctx.restore();
        return;
      }

      const img = loadedImages[idx];
      if (!img) return;
      drawCoverKenBurnsFrame(
        ctx,
        img,
        img.naturalWidth,
        img.naturalHeight,
        width,
        height,
        progress,
        idx,
        alpha
      );
      if (isAnimatedMode) {
        drawAtmosphericEffect(
          ctx,
          scenes[idx].motionEffect,
          particleSets[idx],
          elapsedSec,
          width,
          height
        );
      }
    };

    const renderLoop = (now: number) => {
      if (signal?.aborted || settled) return;

      const elapsed = now - startTime;
      const clampedElapsed = Math.min(elapsed, totalDuration);

      let activeIdx = sceneRanges.findIndex(
        (range) => clampedElapsed >= range.start && clampedElapsed < range.end
      );
      if (activeIdx === -1) activeIdx = scenes.length - 1;

      const activeRange = sceneRanges[activeIdx];
      const sceneElapsed = clampedElapsed - activeRange.start;
      const sceneProgress = sceneElapsed / activeRange.duration;

      ctx.fillStyle = "#131314";
      ctx.fillRect(0, 0, width, height);

      if (activeIdx > 0 && sceneElapsed < crossfadeMs) {
        const fadeRatio = sceneElapsed / crossfadeMs;
        drawSceneVisual(
          activeIdx - 1,
          1,
          1 - fadeRatio,
          sceneElapsed / 1000
        );
        drawSceneVisual(
          activeIdx,
          sceneProgress,
          fadeRatio,
          sceneElapsed / 1000
        );
      } else {
        drawSceneVisual(
          activeIdx,
          sceneProgress,
          1,
          sceneElapsed / 1000
        );
      }

      if (showSubtitles) {
        drawStyledSubtitleOverlay(ctx, scenes[activeIdx].narration, width, height);
      }

      const pct = Math.min(
        99,
        20 + Math.round((clampedElapsed / totalDuration) * 79)
      );
      onProgress?.(
        pct,
        `Recording scene ${activeIdx + 1} of ${scenes.length}...`
      );

      if (elapsed >= totalDuration) {
        onProgress?.(100, "Finalizing video...");
        if (recorder.state === "recording") {
          recorder.stop();
        }
        return;
      }

      rafId = requestAnimationFrame(renderLoop);
    };

    rafId = requestAnimationFrame(renderLoop);
  });
}

export function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5_000);
}
