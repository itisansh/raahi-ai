import { VoiceError, type VoiceTokenLimiter } from "../../services/voice/voice-token-service";
import type { AuthRateLimitStorage } from "../auth/auth-rate-limit";

export interface RateLimiterOptions {
  maxRequests?: number;
  windowMs?: number;
  now?: () => number;
}

const DEFAULT_MAX_REQUESTS = 5;
const DEFAULT_WINDOW_MS = 60_000;

/** Uses the supplied limiter storage, or process-local state for a single Node instance. */
export function createRateLimiter(
  shared: AuthRateLimitStorage | undefined,
  namespace: string,
  options: RateLimiterOptions = {},
): VoiceTokenLimiter {
  const maxRequests = options.maxRequests ?? DEFAULT_MAX_REQUESTS;
  const windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
  const now = options.now ?? Date.now;
  const windowSeconds = Math.max(1, Math.ceil(windowMs / 1000));
  const buckets = new Map<string, { count: number; expiresAt: number }>();
  return {
    async consume(key) {
      if (shared) {
        try {
          const decision = await shared.consume(`${namespace}:${key}`, {
            window: windowSeconds,
            max: maxRequests,
          });
          return decision.allowed;
        } catch {
          throw new VoiceError("voice_unavailable");
        }
      }
      const time = now();
      for (const [bucketKey, bucket] of buckets) {
        if (bucket.expiresAt <= time) buckets.delete(bucketKey);
      }
      let bucket = buckets.get(key);
      if (!bucket) {
        if (buckets.size >= 10_000) throw new VoiceError("voice_unavailable");
        bucket = { count: 0, expiresAt: time + windowMs };
        buckets.set(key, bucket);
      }
      if (bucket.count >= maxRequests) return false;
      bucket.count += 1;
      return true;
    },
  };
}

/** Uses the supplied limiter, or process-local state for a single Node instance. */
export function createVoiceTokenLimiter(
  shared?: AuthRateLimitStorage,
  now: () => number = Date.now,
  namespace = "voice-token",
  options?: Pick<RateLimiterOptions, "maxRequests" | "windowMs">,
): VoiceTokenLimiter {
  return createRateLimiter(shared, namespace, {
    maxRequests: options?.maxRequests ?? DEFAULT_MAX_REQUESTS,
    windowMs: options?.windowMs ?? DEFAULT_WINDOW_MS,
    now,
  });
}
