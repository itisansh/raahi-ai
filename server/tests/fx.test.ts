import { describe, expect, it, vi } from "vitest";
import { FxService } from "../src/services/fx/fx-service";
import type { FxClient, FxRatesSnapshot } from "../src/services/rules/fx";
import { CachedFxClient } from "../src/integrations/fx/cached-fx-client";
import { FrankfurterClient } from "../src/integrations/fx/frankfurter-client";

function snapshot(
  overrides: Partial<FxRatesSnapshot> = {},
): FxRatesSnapshot {
  return {
    date: "2026-07-10",
    base: "JPY",
    provider: "frankfurter",
    rates: [
      { date: "2026-07-10", base: "JPY", quote: "USD", rate: 0.00615 },
      { date: "2026-07-10", base: "JPY", quote: "EUR", rate: 0.00539 },
    ],
    fetchedAt: "2026-07-10T12:00:00.000Z",
    ...overrides,
  };
}

describe("FxService", () => {
  it("maps a rate snapshot to FxRatesData with identity rate for base", async () => {
    const client: FxClient = {
      fetchRates: vi.fn(async () => snapshot()),
    };
    const service = new FxService(client);

    const result = await service.getRates("jpy", ["usd", "eur"]);

    expect(result).toEqual({
      date: "2026-07-10",
      base: "JPY",
      provider: "frankfurter",
      rates: { JPY: 1, USD: 0.00615, EUR: 0.00539 },
      fetchedAt: "2026-07-10T12:00:00.000Z",
    });
    expect(client.fetchRates).toHaveBeenCalledWith({
      base: "JPY",
      quotes: ["USD", "EUR"],
      date: undefined,
    });
  });

  it("rejects an invalid base currency", async () => {
    const client: FxClient = { fetchRates: vi.fn() };
    const service = new FxService(client);
    await expect(service.getRates("JP")).rejects.toMatchObject({
      code: "invalid_currency",
    });
  });
});

describe("CachedFxClient", () => {
  it("serves a cached snapshot within TTL", async () => {
    const inner: FxClient = {
      fetchRates: vi.fn(async () => snapshot()),
    };
    const cached = new CachedFxClient(inner, 60_000);

    const first = await cached.fetchRates({ base: "JPY", quotes: ["USD"] });
    const second = await cached.fetchRates({ base: "JPY", quotes: ["USD"] });

    expect(first).toEqual(second);
    expect(inner.fetchRates).toHaveBeenCalledTimes(1);
  });

  it("bounds cache size to maxEntries and evicts expired entries first", async () => {
    let time = 0;
    const inner: FxClient = {
      fetchRates: vi.fn(async (q) => snapshot({ base: q.base })),
    };
    const cached = new CachedFxClient(inner, 100, 2, () => time);

    await cached.fetchRates({ base: "USD" });
    time = 50;
    await cached.fetchRates({ base: "EUR" });
    expect(cached.size).toBe(2);

    time = 120;
    await cached.fetchRates({ base: "GBP" });
    expect(cached.size).toBe(2);

    const eur = await cached.fetchRates({ base: "EUR" });
    expect(eur.base).toBe("EUR");
    expect(inner.fetchRates).toHaveBeenCalledTimes(3);

    await cached.fetchRates({ base: "INR" });
    expect(cached.size).toBe(2);
  });
});

describe("FrankfurterClient", () => {
  it("passes an abort timeout signal and composes caller signal", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json([{ date: "2026-07-10", base: "JPY", quote: "USD", rate: 0.006 }]),
    );
    try {
      const client = new FrankfurterClient("https://fx.example.test");
      await client.fetchRates({ base: "JPY" });
      expect(fetchSpy.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);

      const caller = new AbortController();
      await client.fetchRates({ base: "JPY" }, caller.signal);
      expect(fetchSpy.mock.calls[1]?.[1]?.signal).toBeInstanceOf(AbortSignal);
      caller.abort(new Error("cancelled"));
      expect(fetchSpy.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
