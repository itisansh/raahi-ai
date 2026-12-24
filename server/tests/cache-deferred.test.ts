import { describe, expect, it, vi } from "vitest";
import { TtlCache } from "../src/integrations/cache/ttl-cache";
import { UnsplashCoverProvider } from "../src/integrations/cover/unsplash-cover-provider";

describe("TtlCache", () => {
  it("never exceeds maxEntries and sweeps expired entries before live ones", async () => {
    let time = 0;
    const cache = new TtlCache<string>(100, 3, () => time);

    await cache.getOrLoad("k1", async () => "v1");
    time = 10;
    await cache.getOrLoad("k2", async () => "v2");
    time = 60;
    await cache.getOrLoad("k3", async () => "v3");
    expect(cache.size).toBe(3);

    // At time=120, k1 (exp 100) and k2 (exp 110) are expired; k3 (exp 160) is fresh.
    time = 120;
    await cache.getOrLoad("k4", async () => "v4");
    expect(cache.size).toBe(2);

    const k3Loader = vi.fn(async () => "v3-new");
    expect(await cache.getOrLoad("k3", k3Loader)).toBe("v3");
    expect(k3Loader).not.toHaveBeenCalled();
  });

  it("evicts least-recently-used entry when all entries are fresh", async () => {
    const time = 0;
    const cache = new TtlCache<number>(1000, 2, () => time);

    await cache.getOrLoad("a", async () => 1);
    await cache.getOrLoad("b", async () => 2);
    // Touch "a" so "b" becomes LRU.
    expect(await cache.getOrLoad("a", async () => 10)).toBe(1);
    await cache.getOrLoad("c", async () => 3);
    expect(cache.size).toBe(2);

    const loadB = vi.fn(async () => 20);
    expect(await cache.getOrLoad("b", loadB)).toBe(20);
    expect(loadB).toHaveBeenCalledTimes(1);
  });

  it("does not store entries when maxEntries is 0", async () => {
    const cache = new TtlCache<string>(1000, 0);
    const loader = vi.fn(async () => "v");
    expect(await cache.getOrLoad("a", loader)).toBe("v");
    expect(cache.size).toBe(0);
    expect(await cache.getOrLoad("a", loader)).toBe("v");
    expect(loader).toHaveBeenCalledTimes(2);
  });
});

describe("UnsplashCoverProvider", () => {
  it("passes an abort timeout signal and composes caller signal", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({ results: [{ urls: { regular: "https://images.example/photo.jpg" } }] }),
    );
    try {
      const provider = new UnsplashCoverProvider("unsplash-key");
      expect(await provider.searchLandscape("Jaipur")).toBe(
        "https://images.example/photo.jpg",
      );
      expect(fetchSpy.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);

      const caller = new AbortController();
      expect(await provider.searchLandscape("Goa", caller.signal)).toBe(
        "https://images.example/photo.jpg",
      );
      expect(fetchSpy.mock.calls[1]?.[1]?.signal).toBeInstanceOf(AbortSignal);
      caller.abort(new Error("cancelled"));
      expect(fetchSpy.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
