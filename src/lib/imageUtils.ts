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
 * Loads an image URL and renders it to an offscreen high-resolution canvas,
 * encoding as crisp 95%-quality JPEG (.jpg) regardless of upstream PNG/WebP/SVG format.
 */
export async function downloadImageAsJpeg(
  sourceUrl: string,
  filenameBase: string
): Promise<void> {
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
    el.onerror = () => reject(new Error("Unable to load image for JPG export."));
    el.src = sourceUrl;
  });

  const width = img.naturalWidth || 1280;
  const height = img.naturalHeight || 720;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");

  if (!ctx) {
    throw new Error("Unable to initialize 2D canvas for JPEG export.");
  }

  // Ensure crisp solid base before JPEG encoding (prevents dark halos on transparent alpha)
  ctx.fillStyle = "#131314";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  const jpegBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error("JPEG compression failed."));
        }
      },
      "image/jpeg",
      0.95
    );
  });

  triggerBlobDownload(jpegBlob, `${safeName}.jpg`);
}
