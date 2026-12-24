// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TripMapThumbnail } from "./TripMapThumbnail";

type Listener = (event?: unknown) => void;

interface MockMapInstance {
  listeners: Map<string, Listener[]>;
  removed: boolean;
  emit: (event: string, payload?: unknown) => void;
}

const mocks = vi.hoisted(() => ({
  active: 0,
  peakActive: 0,
  totalCreated: 0,
  instances: [] as MockMapInstance[],
  dataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ioCallbacks: new Map<Element, IntersectionObserverCallback>(),
  throwOnToDataUrl: false,
}));

vi.mock("@/lib/theme", () => ({
  useResolvedTheme: () => "light",
}));

vi.mock("maplibre-gl", () => {
  class MockMap {
    private readonly instance: MockMapInstance;

    constructor() {
      mocks.totalCreated += 1;
      mocks.active += 1;
      if (mocks.active > mocks.peakActive) {
        mocks.peakActive = mocks.active;
      }
      const listeners = new Map<string, Listener[]>();
      this.instance = {
        listeners,
        removed: false,
        emit: (event: string, payload?: unknown) => {
          for (const cb of [...(listeners.get(event) ?? [])]) {
            cb(payload);
          }
        },
      };
      mocks.instances.push(this.instance);
    }

    once(event: string, cb: Listener) {
      const wrapped: Listener = (payload) => {
        const list = this.instance.listeners.get(event) ?? [];
        this.instance.listeners.set(
          event,
          list.filter((fn) => fn !== wrapped),
        );
        cb(payload);
      };
      this.on(event, wrapped);
    }

    on(event: string, cb: Listener) {
      const list = this.instance.listeners.get(event) ?? [];
      list.push(cb);
      this.instance.listeners.set(event, list);
    }

    getCanvas() {
      return {
        toDataURL: () => {
          if (mocks.throwOnToDataUrl) throw new Error("tainted canvas");
          return mocks.dataUrl;
        },
      };
    }

    remove() {
      if (this.instance.removed) return;
      this.instance.removed = true;
      mocks.active = Math.max(0, mocks.active - 1);
    }
  }

  return { Map: MockMap };
});

class MockIntersectionObserver {
  private readonly cb: IntersectionObserverCallback;
  private elements: Element[] = [];

  constructor(cb: IntersectionObserverCallback) {
    this.cb = cb;
  }

  observe(el: Element) {
    this.elements.push(el);
    mocks.ioCallbacks.set(el, this.cb);
  }

  disconnect() {
    for (const el of this.elements) {
      mocks.ioCallbacks.delete(el);
    }
    this.elements = [];
  }
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.active = 0;
  mocks.peakActive = 0;
  mocks.totalCreated = 0;
  mocks.instances = [];
  mocks.ioCallbacks.clear();
  mocks.throwOnToDataUrl = false;
  vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function setIntersecting(el: Element, isIntersecting: boolean) {
  const cb = mocks.ioCallbacks.get(el);
  if (!cb) return;
  cb(
    [{ target: el, isIntersecting } as IntersectionObserverEntry],
    {} as IntersectionObserver,
  );
}

it("caps active WebGL maps at 2 across 20 visible cards and releases each after snapshot", async () => {
  await act(async () => {
    root.render(
      <div>
        {Array.from({ length: 20 }, (_, i) => (
          <div key={i} className="relative h-24 w-32">
            <TripMapThumbnail
              lat={20 + i * 0.1}
              lng={70 + i * 0.1}
              markerColor="#e11d48"
            />
          </div>
        ))}
      </div>,
    );
  });

  // None mounted while offscreen
  expect(mocks.totalCreated).toBe(0);
  expect(mocks.active).toBe(0);

  // Mark all 20 cards visible
  await act(async () => {
    for (const el of [...mocks.ioCallbacks.keys()]) {
      setIntersecting(el, true);
    }
  });

  expect(mocks.active).toBe(2);
  expect(mocks.peakActive).toBe(2);

  // Drain the queue by emitting idle on each active map instance
  for (let round = 0; round < 30; round += 1) {
    const live = mocks.instances.filter((inst) => !inst.removed);
    if (live.length === 0) break;
    await act(async () => {
      for (const inst of live) {
        inst.emit("idle");
      }
    });
    expect(mocks.active).toBeLessThanOrEqual(2);
  }

  expect(mocks.peakActive).toBe(2);
  expect(mocks.active).toBe(0);
  expect(mocks.totalCreated).toBe(20);
  expect(host.querySelectorAll("img").length).toBe(20);
});

it("reuses cached snapshots on remount without creating new WebGL contexts", async () => {
  const lat = 28.6139;
  const lng = 77.209;

  await act(async () => {
    root.render(
      <div className="relative h-24 w-32">
        <TripMapThumbnail lat={lat} lng={lng} markerColor="#2563eb" />
      </div>,
    );
  });
  await act(async () => {
    for (const el of [...mocks.ioCallbacks.keys()]) {
      setIntersecting(el, true);
    }
  });
  expect(mocks.totalCreated).toBe(1);
  await act(async () => {
    mocks.instances[0]!.emit("idle");
  });
  expect(host.querySelectorAll("img").length).toBe(1);

  await act(async () => {
    root.render(null);
  });
  await act(async () => {
    root.render(
      <div className="relative h-24 w-32">
        <TripMapThumbnail lat={lat} lng={lng} markerColor="#16a34a" />
      </div>,
    );
  });

  expect(mocks.totalCreated).toBe(1);
  expect(mocks.active).toBe(0);
  expect(host.querySelectorAll("img").length).toBe(1);
});

it("releases the slot and falls back cleanly when canvas snapshot throws", async () => {
  mocks.throwOnToDataUrl = true;
  await act(async () => {
    root.render(
      <div className="relative h-24 w-32">
        <TripMapThumbnail lat={12.9716} lng={77.5946} markerColor="#f59e0b" />
      </div>,
    );
  });
  await act(async () => {
    for (const el of [...mocks.ioCallbacks.keys()]) {
      setIntersecting(el, true);
    }
  });
  await act(async () => {
    mocks.instances[0]!.emit("idle");
  });

  expect(mocks.active).toBe(0);
  expect(host.querySelectorAll("img").length).toBe(0);
  // Pin overlay still renders in fallback state
  expect(host.querySelectorAll("svg").length).toBe(1);
});
