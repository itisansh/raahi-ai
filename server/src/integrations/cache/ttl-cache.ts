interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export const DEFAULT_TTL_CACHE_MAX_ENTRIES = 500;

/**
 * Bounded in-memory cache with LRU eviction, expired-entry sweeping,
 * single-flight coalescing, and stale-while-revalidate semantics.
 */
export class TtlCache<T = unknown> {
  private cache = new Map<string, CacheEntry<T>>();
  private inFlight = new Map<string, Promise<T>>();
  private readonly maxEntries: number;

  constructor(
    private ttlMs: number,
    maxEntries: number = DEFAULT_TTL_CACHE_MAX_ENTRIES,
    private now: () => number = Date.now,
  ) {
    this.maxEntries = Math.max(0, Math.floor(maxEntries));
  }

  get size(): number {
    return this.cache.size;
  }

  async getOrLoad<V extends T = T>(key: string, loader: () => Promise<V>): Promise<V> {
    const cached = this.cache.get(key);
    const now = this.now();

    if (cached && cached.expiresAt > now) {
      // Refresh insertion order for LRU eviction.
      this.cache.delete(key);
      this.cache.set(key, cached);
      return cached.value as V;
    }

    const stale = cached?.value as V | undefined;
    const refresh = this.startRefresh(key, loader);

    if (stale !== undefined) {
      // Return stale data immediately and refresh in the background.
      refresh.catch(() => {});
      return stale;
    }

    return refresh;
  }

  private startRefresh<V extends T>(key: string, loader: () => Promise<V>): Promise<V> {
    let refresh = this.inFlight.get(key) as Promise<V> | undefined;
    if (!refresh) {
      refresh = loader()
        .then((value) => {
          this.set(key, value);
          return value;
        })
        .finally(() => {
          this.inFlight.delete(key);
        });
      this.inFlight.set(key, refresh);
    }
    return refresh;
  }

  private set(key: string, value: T): void {
    if (this.maxEntries <= 0) return;
    const now = this.now();
    this.cache.delete(key);
    if (this.cache.size >= this.maxEntries) {
      this.sweepExpired(now);
    }
    while (this.cache.size >= this.maxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
    this.cache.set(key, { value, expiresAt: now + this.ttlMs });
  }

  private sweepExpired(now: number): void {
    for (const [entryKey, entry] of this.cache) {
      if (entry.expiresAt <= now) {
        this.cache.delete(entryKey);
      }
    }
  }
}
