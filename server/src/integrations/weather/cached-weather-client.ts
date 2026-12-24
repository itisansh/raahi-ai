import type {
  WeatherClient,
  WeatherForecastQuery,
  WeatherForecastSnapshot,
  WeatherGranularity,
} from "../../services/rules/weather";
import { DEFAULT_TTL_CACHE_MAX_ENTRIES, TtlCache } from "../cache/ttl-cache";

const ONE_HOUR_MS = 60 * 60 * 1000;
const HOURLY_BUCKET_SECONDS = 60 * 60; // 1 h
const DAILY_BUCKET_SECONDS = 10 * 24 * 60 * 60; // 10 days

export class CachedWeatherClient implements WeatherClient {
  private readonly store: TtlCache<WeatherForecastSnapshot>;

  constructor(
    private client: WeatherClient,
    ttlMs: number = ONE_HOUR_MS,
    maxEntries: number = DEFAULT_TTL_CACHE_MAX_ENTRIES,
    now: () => number = Date.now,
  ) {
    this.store = new TtlCache<WeatherForecastSnapshot>(ttlMs, maxEntries, now);
  }

  get size(): number {
    return this.store.size;
  }

  async fetchForecast(query: WeatherForecastQuery): Promise<WeatherForecastSnapshot> {
    const cacheStart = bucketStart(query.granularity, query.start);
    const count = query.count ?? 10;
    const key = [
      query.granularity,
      roundCoordinate(query.lat),
      roundCoordinate(query.lon),
      cacheStart,
      query.lang,
      count,
    ].join(":");

    return this.store.getOrLoad(key, () =>
      this.client.fetchForecast({
        ...query,
        start: cacheStart,
        count,
      }),
    );
  }
}

function roundCoordinate(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function bucketStart(granularity: WeatherGranularity, start: number): number {
  if (granularity === "hourly") {
    return Math.floor(start / HOURLY_BUCKET_SECONDS) * HOURLY_BUCKET_SECONDS;
  }
  return Math.floor(start / DAILY_BUCKET_SECONDS) * DAILY_BUCKET_SECONDS;
}
