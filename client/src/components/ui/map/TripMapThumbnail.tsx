import { useEffect, useRef, useState } from "react";
import { Map as MlMap } from "maplibre-gl";
import { useResolvedTheme } from "@/lib/theme";
import { cn } from "@/lib";
import { mapStyleUrlForTheme, type MapTheme } from "./map-theme";

const MAX_ACTIVE_MAPS = 2;
const MAX_CACHE_ENTRIES = 64;
const SNAPSHOT_TIMEOUT_MS = 12_000;
const INTERSECTION_ROOT_MARGIN = "120px";

const snapshotCache = new Map<string, string>();

interface ThumbnailJob {
  key: string;
  lat: number;
  lng: number;
  theme: MapTheme;
  container: HTMLDivElement;
  cancelled: boolean;
  onSnapshot: (dataUrl: string) => void;
  onFailed: () => void;
}

const pendingQueue: ThumbnailJob[] = [];
let activeCount = 0;

function getCachedSnapshot(key: string): string | undefined {
  const hit = snapshotCache.get(key);
  if (!hit) return undefined;
  // Refresh insertion order for simple LRU eviction.
  snapshotCache.delete(key);
  snapshotCache.set(key, hit);
  return hit;
}

function setCachedSnapshot(key: string, dataUrl: string): void {
  if (snapshotCache.has(key)) {
    snapshotCache.delete(key);
  } else if (snapshotCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = snapshotCache.keys().next().value;
    if (oldest !== undefined) snapshotCache.delete(oldest);
  }
  snapshotCache.set(key, dataUrl);
}

function removeFromQueue(job: ThumbnailJob): void {
  const idx = pendingQueue.indexOf(job);
  if (idx !== -1) pendingQueue.splice(idx, 1);
}

function isValidDataUrl(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.startsWith("data:image/") &&
    value.length > 32
  );
}

function startJob(job: ThumbnailJob): () => void {
  activeCount += 1;
  let finished = false;
  let map: MlMap | null = null;
  let timeoutId: number | null = null;

  const finish = () => {
    if (finished) return;
    finished = true;
    if (timeoutId !== null) {
      window.clearTimeout(timeoutId);
      timeoutId = null;
    }
    if (map) {
      const toRemove = map;
      map = null;
      try {
        toRemove.remove();
      } catch {
        // Ignore teardown errors from already-lost WebGL contexts.
      }
    }
    activeCount = Math.max(0, activeCount - 1);
    pumpQueue();
  };

  const fail = () => {
    if (finished) return;
    const wasCancelled = job.cancelled;
    finish();
    if (!wasCancelled) job.onFailed();
  };

  const capture = () => {
    if (finished) return;
    if (job.cancelled) {
      finish();
      return;
    }
    try {
      const canvas = map?.getCanvas();
      const dataUrl = canvas?.toDataURL("image/png");
      if (isValidDataUrl(dataUrl)) {
        setCachedSnapshot(job.key, dataUrl);
        finish();
        job.onSnapshot(dataUrl);
        return;
      }
    } catch {
      // Canvas tainted, WebGL lost, or toDataURL unavailable.
    }
    fail();
  };

  try {
    map = new MlMap({
      container: job.container,
      style: mapStyleUrlForTheme(job.theme),
      center: [job.lng, job.lat],
      zoom: 10.5,
      interactive: false,
      attributionControl: false,
      fadeDuration: 0,
      preserveDrawingBuffer: true,
    });
    map.once("idle", capture);
    map.on("error", (event: { sourceId?: unknown }) => {
      // Ignore individual tile/source errors; only abort on fatal style errors.
      if (!event?.sourceId) fail();
    });
    map.on("webglcontextlost", fail);
    timeoutId = window.setTimeout(fail, SNAPSHOT_TIMEOUT_MS);
  } catch {
    fail();
  }

  return () => {
    job.cancelled = true;
    finish();
  };
}

const activeCancels = new Map<ThumbnailJob, () => void>();

function pumpQueue(): void {
  while (activeCount < MAX_ACTIVE_MAPS && pendingQueue.length > 0) {
    const job = pendingQueue.shift()!;
    if (job.cancelled) continue;
    const cached = getCachedSnapshot(job.key);
    if (cached) {
      job.onSnapshot(cached);
      continue;
    }
    let cancelActive: (() => void) | null = null;
    const wrappedJob: ThumbnailJob = {
      ...job,
      onSnapshot: (url) => {
        activeCancels.delete(job);
        job.onSnapshot(url);
      },
      onFailed: () => {
        activeCancels.delete(job);
        job.onFailed();
      },
    };
    const origCancel = () => {
      job.cancelled = true;
      wrappedJob.cancelled = true;
      cancelActive?.();
      activeCancels.delete(job);
    };
    activeCancels.set(job, origCancel);
    cancelActive = startJob(wrappedJob);
  }
}

function enqueueSnapshot(job: ThumbnailJob): () => void {
  const cached = getCachedSnapshot(job.key);
  if (cached) {
    job.onSnapshot(cached);
    return () => {};
  }
  pendingQueue.push(job);
  pumpQueue();
  return () => {
    job.cancelled = true;
    removeFromQueue(job);
    const cancelActive = activeCancels.get(job);
    if (cancelActive) cancelActive();
  };
}

function snapshotCacheKey(theme: MapTheme, lat: number, lng: number): string {
  return `${theme}|${lat.toFixed(4)}|${lng.toFixed(4)}`;
}

export function TripMapThumbnail({
  lat,
  lng,
  markerColor,
  attributionClassName,
}: {
  lat: number;
  lng: number;
  markerColor: string;
  attributionClassName?: string;
}) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const theme = useResolvedTheme();
  const cacheKey = snapshotCacheKey(theme, lat, lng);

  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(
    () => getCachedSnapshot(cacheKey) ?? null,
  );
  const [failed, setFailed] = useState(false);
  const [inView, setInView] = useState(
    () => typeof IntersectionObserver === "undefined",
  );

  useEffect(() => {
    const cached = getCachedSnapshot(cacheKey);
    setSnapshotUrl(cached ?? null);
    setFailed(false);
  }, [cacheKey]);

  useEffect(() => {
    if (snapshotUrl) return;
    const node = wrapperRef.current;
    if (!node) return;
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((entry) => entry.isIntersecting);
        setInView(visible);
      },
      { rootMargin: INTERSECTION_ROOT_MARGIN },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [snapshotUrl]);

  useEffect(() => {
    if (!inView || snapshotUrl || failed) return;
    const cached = getCachedSnapshot(cacheKey);
    if (cached) {
      setSnapshotUrl(cached);
      return;
    }
    const container = mapContainerRef.current;
    if (!container) return;

    return enqueueSnapshot({
      key: cacheKey,
      lat,
      lng,
      theme,
      container,
      cancelled: false,
      onSnapshot: (dataUrl) => setSnapshotUrl(dataUrl),
      onFailed: () => setFailed(true),
    });
  }, [cacheKey, failed, inView, lat, lng, snapshotUrl, theme]);

  return (
    <div
      ref={wrapperRef}
      className="absolute inset-0 overflow-hidden bg-muted/60"
      aria-hidden="true"
    >
      {!snapshotUrl && (
        <div
          className="absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,color-mix(in_srgb,var(--brand)_12%,transparent),transparent_65%),linear-gradient(to_right,color-mix(in_srgb,var(--border)_55%,transparent)_1px,transparent_1px),linear-gradient(to_bottom,color-mix(in_srgb,var(--border)_55%,transparent)_1px,transparent_1px)] bg-[size:100%_100%,24px_24px,24px_24px]"
        />
      )}
      {!snapshotUrl && !failed && (
        <div ref={mapContainerRef} className="size-full" />
      )}
      {snapshotUrl && (
        <img
          src={snapshotUrl}
          alt=""
          className="absolute inset-0 size-full object-cover"
          decoding="async"
          draggable={false}
        />
      )}
      <svg
        viewBox="0 0 27 41"
        className="pointer-events-none absolute left-1/2 top-1/2 h-[27px] w-[18px] -translate-x-1/2 -translate-y-full drop-shadow-sm"
        aria-hidden="true"
      >
        <path
          d="M13.5 0C6.044 0 0 6.044 0 13.5 0 23.625 13.5 41 13.5 41S27 23.625 27 13.5C27 6.044 20.956 0 13.5 0Z"
          fill={markerColor}
        />
        <circle cx="13.5" cy="13.5" r="5" fill="#fff" />
      </svg>
      <span
        className={cn(
          "absolute bottom-1 left-1.5 rounded bg-background/75 px-1 py-0.5 text-[8px] text-muted-foreground backdrop-blur-sm",
          attributionClassName,
        )}
      >
        © OpenStreetMap · © CARTO
      </span>
    </div>
  );
}
