import { getAspectDimensions, type AspectRatio } from "@/lib/types";

/**
 * Generates a positive 31-bit integer seed used as an immutable characterSeed across all scenes.
 */
export function createRandomSeed(): number {
  return Math.floor(Math.random() * 2_000_000_000) + 1;
}

/**
 * Builds a Studio Ghibli Pollinations AI URL matching the active 16:9 or 9:16 aspect ratio.
 */
export function buildPollinationsImageUrl(
  imagePrompt: string,
  seed: number,
  aspectRatio: AspectRatio = "16:9"
): string {
  const { width, height } = getAspectDimensions(aspectRatio);
  const cleanPrompt = imagePrompt.replace(/\s+/g, " ").trim();
  const encodedPrompt = encodeURIComponent(cleanPrompt);
  return `https://image.pollinations.ai/prompt/${encodedPrompt}?width=${width}&height=${height}&nologo=true&model=flux&seed=${seed}`;
}
