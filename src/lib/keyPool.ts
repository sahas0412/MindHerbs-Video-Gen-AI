const keyCooldownMap = new Map<string, number>();
const roundRobinOffsetMap = new Map<string, number>();

/**
 * Parses comma-separated API keys from an environment variable value.
 */
export function parseKeyPool(rawValue?: string): string[] {
  if (!rawValue) return [];
  return rawValue
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

/**
 * Returns keys ordered by round-robin rotation, prioritizing keys not in cooldown.
 */
export function getOrderedKeyPool(
  provider: string,
  rawEnvValue?: string
): string[] {
  const keys = parseKeyPool(rawEnvValue);
  if (keys.length <= 1) return keys;

  const offset = roundRobinOffsetMap.get(provider) ?? 0;
  roundRobinOffsetMap.set(provider, (offset + 1) % keys.length);

  const rotated = [...keys.slice(offset), ...keys.slice(0, offset)];
  const now = Date.now();
  const healthy = rotated.filter(
    (k) => (keyCooldownMap.get(`${provider}:${k}`) ?? 0) <= now
  );
  const cooling = rotated.filter(
    (k) => (keyCooldownMap.get(`${provider}:${k}`) ?? 0) > now
  );

  return [...healthy, ...cooling];
}

/**
 * Marks a specific provider key as temporarily cooled down after 429/402/503.
 */
export function markKeyCooldown(
  provider: string,
  key: string,
  durationMs = 60_000
): void {
  keyCooldownMap.set(`${provider}:${key}`, Date.now() + durationMs);
}

/**
 * Checks whether a specific provider key is currently inside its cooldown window.
 */
export function isKeyCoolingDown(provider: string, key: string): boolean {
  return (keyCooldownMap.get(`${provider}:${key}`) ?? 0) > Date.now();
}

/**
 * Marks an entire upstream endpoint (e.g. ZeroGPU space or paid router) on cooldown.
 */
export function markEndpointCooldown(
  endpointKey: string,
  durationMs = 180_000
): void {
  keyCooldownMap.set(`endpoint:${endpointKey}`, Date.now() + durationMs);
}

/**
 * Checks whether an entire upstream endpoint is temporarily bypassed.
 */
export function isEndpointCoolingDown(endpointKey: string): boolean {
  return (keyCooldownMap.get(`endpoint:${endpointKey}`) ?? 0) > Date.now();
}

/**
 * Helper to fetch with a strict AbortController timeout.
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}
