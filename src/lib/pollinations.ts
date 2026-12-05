/**
 * Generates a positive 31-bit integer seed for reproducible yet varied visuals.
 */
export function createRandomSeed(): number {
  return Math.floor(Math.random() * 2_000_000_000) + 1;
}

/**
 * Builds the Pollinations AI 16:9 image generation URL using FLUX quality routing.
 */
export function buildPollinationsImageUrl(
  imagePrompt: string,
  seed: number
): string {
  const cleanPrompt = imagePrompt.replace(/\s+/g, " ").trim();
  const encodedPrompt = encodeURIComponent(cleanPrompt);
  return `https://image.pollinations.ai/prompt/${encodedPrompt}?width=1280&height=720&nologo=true&model=flux&seed=${seed}`;
}
