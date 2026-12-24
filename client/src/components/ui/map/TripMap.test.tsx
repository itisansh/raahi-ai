// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TripMap } from "./TripMap";

type Listener = (event?: unknown) => void;

const mocks = vi.hoisted(() => ({
  listeners: new Map<string, Listener[]>(),
  resize: vi.fn(),
  fitBounds: vi.fn(),
  flyTo: vi.fn(),
  remove: vi.fn(),
  markerCount: 0,
  styleLoaded: false,
  resizeCallback: null as (() => void) | null,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { resolvedLanguage: "en", language: "en" } }),
}));
vi.mock("@/lib/theme", () => ({
  useResolvedTheme: () => "light",
}));
vi.mock("@/lib/api", () => ({
  reversePlace: vi.fn().mockResolvedValue(null),
}));
vi.mock("maplibre-gl", () => {
  class MockMap {
    on(event: string, cb: Listener) {
      const list = mocks.listeners.get(event) ?? [];
      list.push(cb);
      mocks.listeners.set(event, list);
    }
    off() {}
    addControl() {}
    getContainer() {
      return document.createElement("div");
    }
    getCanvas() {
      return document.createElement("canvas");
    }
    resize = mocks.resize;
    fitBounds = mocks.fitBounds;
    flyTo = mocks.flyTo;
    getZoom() {
      return 10;
    }
    isStyleLoaded() {
      return mocks.styleLoaded;
    }
    setStyle() {}
    remove = mocks.remove;
  }
  class MockMarker {
    constructor() {
      mocks.markerCount += 1;
    }
    setLngLat() {
      return this;
    }
    addTo() {
      return this;
    }
    remove() {}
  }
  class MockPopup {
    setLngLat() {
      return this;
    }
    setText() {
      return this;
    }
    setDOMContent() {
      return this;
    }
    addTo() {
      return this;
    }
    remove() {}
  }
  class MockLngLatBounds {
    extend() {
      return this;
    }
  }
  class MockNavigationControl {}
  class MockGeolocateControl {
    on() {}
    trigger() {}
  }
  return {
    Map: MockMap,
    Marker: MockMarker,
    Popup: MockPopup,
    LngLatBounds: MockLngLatBounds,
    NavigationControl: MockNavigationControl,
    GeolocateControl: MockGeolocateControl,
  };
});

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listeners.clear();
  mocks.markerCount = 0;
  mocks.styleLoaded = false;
  mocks.resizeCallback = null;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(cb: () => void) {
        mocks.resizeCallback = cb;
      }
      observe() {}
      disconnect() {}
    },
  );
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

function emit(event: string, payload?: unknown) {
  for (const cb of mocks.listeners.get(event) ?? []) {
    cb(payload);
  }
}

it("ignores tile errors after ready and only resizes on ResizeObserver", async () => {
  await act(async () => {
    root.render(
      <TripMap
        day={0}
        stops={[{ id: "s1", day: 1, num: 1, name: "Hawa Mahal", lat: 26.92, lng: 75.82, color: "#000000", transit: false }]}
        unavailableLabel="Map unavailable"
      />,
    );
  });

  // Source error before ready should not show overlay
  await act(async () => emit("error", { sourceId: "tiles", error: new Error("tile 404") }));
  expect(host.textContent).not.toContain("Map unavailable");

  // Non-source error before style loads shows overlay, then style.load clears it
  await act(async () => emit("error", { error: new Error("style fetch failed") }));
  expect(host.textContent).toContain("Map unavailable");

  mocks.styleLoaded = true;
  await act(async () => emit("style.load"));
  expect(host.textContent).not.toContain("Map unavailable");

  // Errors after ready must not permanently hide the map
  await act(async () => emit("error", { error: new Error("transient") }));
  expect(host.textContent).not.toContain("Map unavailable");

  const markersAfterLoad = mocks.markerCount;
  const fitsAfterLoad = mocks.fitBounds.mock.calls.length;
  mocks.resize.mockClear();

  await act(async () => mocks.resizeCallback?.());
  expect(mocks.resize).toHaveBeenCalledTimes(1);
  expect(mocks.markerCount).toBe(markersAfterLoad);
  expect(mocks.fitBounds.mock.calls.length).toBe(fitsAfterLoad);
});
