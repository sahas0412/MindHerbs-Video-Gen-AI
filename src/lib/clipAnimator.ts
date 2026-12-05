import {
  getAspectDimensions,
  type AspectRatio,
  type SceneItem,
} from "@/lib/types";
import {
  createAtmosphericParticles,
  drawAtmosphericEffect,
  drawCoverKenBurnsFrame,
  drawStyledSubtitleOverlay,
} from "@/lib/particles";

export interface ClipRenderOptions {
  scene: SceneItem;
  imageUrl: string;
  aspectRatio: AspectRatio;
  audioDataUrl?: string;
  showSubtitles: boolean;
  signal?: AbortSignal;
}

export interface ClipRenderResult {
  blob: Blob;
  blobUrl: string;
  durationMs: number;
  mimeType: string;
}

export function estimateSceneDurationMs(narration: string): number {
  const words = narration.trim().split(/\s+/).filter(Boolean).length;
  return Math.min(11_000, Math.max(4_500, Math.round(words * 420 + 1_300)));
}

export function selectVideoMimeType(withAudio: boolean): string {
  if (typeof MediaRecorder === "undefined") {
    throw new Error("MediaRecorder is not supported in this browser.");
  }

  const candidates = withAudio
    ? [
        "video/webm;codecs=vp9,opus",
        "video/webm;codecs=vp8,opus",
        "video/webm",
        "video/mp4",
      ]
    : [
        "video/webm;codecs=vp9",
        "video/webm;codecs=vp8",
        "video/webm",
        "video/mp4;codecs=avc1",
        "video/mp4",
      ];

  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }

  return "";
}

export async function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    if (!src.startsWith("data:") && !src.startsWith("blob:")) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to load scene image."));
    img.src = src;
  });
}

export async function decodeAudioBufferFromUrl(
  ctx: AudioContext,
  url: string
): Promise<AudioBuffer | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const arr = await res.arrayBuffer();
    return await ctx.decodeAudioData(arr);
  } catch {
    return null;
  }
}

export async function renderAnimatedSceneClip({
  scene,
  imageUrl,
  aspectRatio,
  audioDataUrl,
  showSubtitles,
  signal,
}: ClipRenderOptions): Promise<ClipRenderResult> {
  const img = await loadImageElement(imageUrl);

  const { width, height } = getAspectDimensions(aspectRatio);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Unable to initialize 2D canvas.");
  }

  let audioCtx: AudioContext | null = null;
  let audioBuffer: AudioBuffer | null = null;
  let audioDest: MediaStreamAudioDestinationNode | null = null;

  if (audioDataUrl && typeof AudioContext !== "undefined") {
    try {
      audioCtx = new AudioContext();
      audioBuffer = await decodeAudioBufferFromUrl(audioCtx, audioDataUrl);
      if (audioBuffer) {
        audioDest = audioCtx.createMediaStreamDestination();
      }
    } catch {
      audioCtx = null;
      audioBuffer = null;
      audioDest = null;
    }
  }

  const durationMs = audioBuffer
    ? Math.max(3_800, Math.round(audioBuffer.duration * 1000 + 350))
    : estimateSceneDurationMs(scene.narration);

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
        videoBitsPerSecond: 4_000_000,
      })
    : new MediaRecorder(combinedStream);

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const particles = createAtmosphericParticles(
    scene.motionEffect,
    scene.seed,
    width,
    height
  );

  return await new Promise<ClipRenderResult>((resolve, reject) => {
    let rafId = 0;
    let settled = false;
    let sourceNode: AudioBufferSourceNode | null = null;

    const cleanup = () => {
      cancelAnimationFrame(rafId);
      try {
        sourceNode?.stop();
      } catch {
        // ignore
      }
      combinedStream.getTracks().forEach((t) => t.stop());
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
      reject(new DOMException("Clip render cancelled", "AbortError"));
    };

    signal?.addEventListener("abort", handleAbort, { once: true });

    recorder.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`Clip ${scene.sceneNumber} encoding failed.`));
    };

    recorder.onstop = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const outMime = recorder.mimeType || mimeType || "video/webm";
      const blob = new Blob(chunks, { type: outMime });
      const blobUrl = URL.createObjectURL(blob);
      resolve({
        blob,
        blobUrl,
        durationMs,
        mimeType: outMime,
      });
    };

    if (audioCtx && audioBuffer && audioDest) {
      if (audioCtx.state === "suspended") {
        void audioCtx.resume().catch(() => {});
      }
      sourceNode = audioCtx.createBufferSource();
      sourceNode.buffer = audioBuffer;
      sourceNode.connect(audioDest);
      sourceNode.start(audioCtx.currentTime + 0.08);
    }

    const startTime = performance.now();
    recorder.start(200);

    const tick = (now: number) => {
      if (signal?.aborted || settled) return;
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);

      ctx.fillStyle = "#131314";
      ctx.fillRect(0, 0, width, height);

      drawCoverKenBurnsFrame(
        ctx,
        img,
        img.naturalWidth,
        img.naturalHeight,
        width,
        height,
        progress,
        scene.sceneNumber - 1,
        1
      );

      drawAtmosphericEffect(
        ctx,
        scene.motionEffect,
        particles,
        elapsed / 1000,
        width,
        height
      );

      if (showSubtitles) {
        drawStyledSubtitleOverlay(ctx, scene.narration, width, height);
      }

      if (elapsed >= durationMs) {
        if (recorder.state === "recording") {
          recorder.stop();
        }
        return;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
  });
}
