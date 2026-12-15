import { getAspectDimensions, type AspectRatio } from "@/lib/types";

/**
 * Generates a positive 31-bit integer seed used for reproducible variation & regeneration.
 */
export function createRandomSeed(): number {
  return Math.floor(Math.random() * 2_000_000_000) + 1;
}

/**
 * Builds a deterministic fallback Pollinations URL sized cleanly for 16:9 or 9:16.
 */
export function buildPollinationsImageUrl(
  imagePrompt: string,
  seed: number,
  aspectRatio: AspectRatio = "16:9"
): string {
  const { width, height } = getAspectDimensions(aspectRatio);
  const cleanPrompt = imagePrompt.replace(/\s+/g, " ").trim().slice(0, 480);
  const encodedPrompt = encodeURIComponent(cleanPrompt);
  return `https://image.pollinations.ai/prompt/${encodedPrompt}?width=${width}&height=${height}&nologo=true&seed=${seed}`;
}
