import type {
  FxClient,
  FxRatesQuery,
  FxRatesSnapshot,
} from "../../services/rules/fx";
import { DEFAULT_TTL_CACHE_MAX_ENTRIES, TtlCache } from "../cache/ttl-cache";

/** Daily reference rates change once per business day; cache for 6h with SWR. */
const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

export class CachedFxClient implements FxClient {
  private readonly store: TtlCache<FxRatesSnapshot>;

  constructor(
    private client: FxClient,
    ttlMs: number = SIX_HOURS_MS,
    maxEntries: number = DEFAULT_TTL_CACHE_MAX_ENTRIES,
    now: () => number = Date.now,
  ) {
    this.store = new TtlCache<FxRatesSnapshot>(ttlMs, maxEntries, now);
  }

  get size(): number {
    return this.store.size;
  }

  async fetchRates(query: FxRatesQuery): Promise<FxRatesSnapshot> {
    const quotesKey = [...(query.quotes ?? [])].map((c) => c.toUpperCase()).sort().join(",");
    const key = [query.base.toUpperCase(), quotesKey, query.date ?? "latest"].join(":");

    return this.store.getOrLoad(key, () => this.client.fetchRates(query));
  }
}
