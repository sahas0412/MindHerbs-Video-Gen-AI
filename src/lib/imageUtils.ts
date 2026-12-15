import { getAspectDimensions, type AspectRatio } from "@/lib/types";

/**
 * Triggers a clean browser download for a binary Blob.
 */
export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Applies a subtle, artifact-free Unsharp Mask micro-detail pass in RGB space
 * (clamped edge contrast so 4K upscaled hair, eyes, foliage & fabric look crisp).
 */
function applyMicroDetailSharpen(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  strength = 0.28
): void {
  const srcData = ctx.getImageData(0, 0, width, height);
  const src = srcData.data;
  const out = new Uint8ClampedArray(src.length);
  const rowStride = width * 4;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * rowStride + x * 4;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) {
        out[idx] = src[idx];
        out[idx + 1] = src[idx + 1];
        out[idx + 2] = src[idx + 2];
        out[idx + 3] = src[idx + 3];
        continue;
      }

      const up = idx - rowStride;
      const down = idx + rowStride;
      const left = idx - 4;
      const right = idx + 4;

      for (let c = 0; c < 3; c++) {
        const center = src[idx + c];
        const avgNeighbors =
          (src[up + c] + src[down + c] + src[left + c] + src[right + c]) * 0.25;
        const delta = Math.max(-24, Math.min(24, center - avgNeighbors));
        out[idx + c] = center + delta * strength;
      }
      out[idx + 3] = src[idx + 3];
    }
  }

  ctx.putImageData(new ImageData(out, width, height), 0, 0);
}

/**
 * Loads the generated image, performs high-precision staged upscaling to Ultra 4K
 * (3840x2160 for 16:9 or 2160x3840 for 9:16), applies micro-detail crisping,
 * and downloads a 96%-quality JPEG (.jpg).
 */
export async function downloadImageAsJpeg(
  sourceUrl: string,
  filenameBase: string,
  aspectRatio: AspectRatio = "16:9"
): Promise<{ width: number; height: number }> {
  const safeName =
    filenameBase
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "mindherbs-image";

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    if (!sourceUrl.startsWith("data:") && !sourceUrl.startsWith("blob:")) {
      el.crossOrigin = "anonymous";
    }
    el.onload = () => resolve(el);
    el.onerror = () =>
      reject(new Error("Unable to load image for Ultra 4K JPG export."));
    el.src = sourceUrl;
  });

  const { ultra4kWidth, ultra4kHeight } = getAspectDimensions(aspectRatio);
  const srcW = img.naturalWidth || 1920;
  const srcH = img.naturalHeight || 1080;

  // Step 1: Intermediate high-quality pass when image is < 70% of 4K target (prevents aliasing)
  let workCanvas: HTMLCanvasElement | null = null;
  if (srcW < ultra4kWidth * 0.72) {
    workCanvas = document.createElement("canvas");
    workCanvas.width = Math.round((srcW + ultra4kWidth) * 0.5);
    workCanvas.height = Math.round((srcH + ultra4kHeight) * 0.5);
    const workCtx = workCanvas.getContext("2d");
    if (workCtx) {
      workCtx.imageSmoothingEnabled = true;
      workCtx.imageSmoothingQuality = "high";
      workCtx.drawImage(img, 0, 0, workCanvas.width, workCanvas.height);
    } else {
      workCanvas = null;
    }
  }

  // Step 2: Final True Ultra 4K Canvas (3840x2160 or 2160x3840) with cover crop & sharpening
  const canvas = document.createElement("canvas");
  canvas.width = ultra4kWidth;
  canvas.height = ultra4kHeight;
  const ctx = canvas.getContext("2d");

  if (!ctx) {
    throw new Error("Unable to initialize 2D canvas for Ultra 4K JPEG export.");
  }

  ctx.fillStyle = "#131314";
  ctx.fillRect(0, 0, ultra4kWidth, ultra4kHeight);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  const drawSource = workCanvas ?? img;
  const drawW = workCanvas ? workCanvas.width : srcW;
  const drawH = workCanvas ? workCanvas.height : srcH;

  // Cover-fit cleanly to preserve exact 16:9 / 9:16 4K dimensions
  const srcRatio = drawW / Math.max(1, drawH);
  const dstRatio = ultra4kWidth / ultra4kHeight;
  let sx = 0;
  let sy = 0;
  let sw = drawW;
  let sh = drawH;
  if (srcRatio > dstRatio) {
    sw = drawH * dstRatio;
    sx = (drawW - sw) * 0.5;
  } else if (srcRatio < dstRatio) {
    sh = drawW / dstRatio;
    sy = (drawH - sh) * 0.5;
  }

  ctx.drawImage(drawSource, sx, sy, sw, sh, 0, 0, ultra4kWidth, ultra4kHeight);

  // Subtle crisp luminance sharpening pass for fine textures at 4K scale
  try {
    applyMicroDetailSharpen(ctx, ultra4kWidth, ultra4kHeight, 0.28);
  } catch {
    // Non-fatal if canvas is read-tainted on external fallback URL
  }

  const jpegBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error("Ultra 4K JPEG compression failed."));
        }
      },
      "image/jpeg",
      0.96
    );
  });

  triggerBlobDownload(jpegBlob, `${safeName}-4k.jpg`);
  return { width: ultra4kWidth, height: ultra4kHeight };
}
