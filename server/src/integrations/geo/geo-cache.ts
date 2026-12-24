import { DEFAULT_TTL_CACHE_MAX_ENTRIES, TtlCache } from "../cache/ttl-cache";

/**
 * In-memory cache with single-flight, stale-while-revalidate, and bounded size,
 * mirroring CachedWeatherClient for geo upstream calls.
 */
export class GeoCache {
  private readonly store: TtlCache<unknown>;

  constructor(
    ttlMs: number,
    maxEntries: number = DEFAULT_TTL_CACHE_MAX_ENTRIES,
    now: () => number = Date.now,
  ) {
    this.store = new TtlCache<unknown>(ttlMs, maxEntries, now);
  }

  get size(): number {
    return this.store.size;
  }

  async getOrLoad<T>(key: string, loader: () => Promise<T>): Promise<T> {
    return this.store.getOrLoad<T>(key, loader);
  }
}

export function roundCoordinate(value: number): number {
  return Math.round(value * 1000) / 1000;
}
