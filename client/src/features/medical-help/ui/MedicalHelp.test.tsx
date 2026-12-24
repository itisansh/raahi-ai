// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MedicalHelp } from "./MedicalHelp";

const mocks = vi.hoisted(() => ({
  apiFetch: vi.fn(),
}));

vi.mock("@/lib/api", () => ({ apiFetch: mocks.apiFetch }));
vi.mock("@/lib", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("@/lib");
  return { ...actual, useNetworkStatus: () => true };
});

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("AbortSignal", {
    any: (signals: AbortSignal[]) => signals[0]!,
    timeout: () => new AbortController().signal,
  });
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

it("sanitizes tel: href characters outside digits, +, -, (), and spaces", async () => {
  mocks.apiFetch.mockResolvedValue({
    status: "listings",
    source: "OpenStreetMap",
    sourceUrl: "https://example.com",
    checkedAt: "2026-01-01T00:00:00.000Z",
    location: { label: "Jaipur", lat: 26.9, lng: 75.8 },
    places: [
      {
        id: "p1",
        name: "City Hospital",
        distanceMeters: 500,
        address: "MG Road",
        publishedHours: [],
        phone: "+91 (141) 256-0291;ext=99<script>",
        lat: 26.91,
        lng: 75.81,
      },
      {
        id: "p2",
        name: "No Valid Phone Clinic",
        distanceMeters: 700,
        address: "Station Road",
        publishedHours: [],
        phone: "N/A",
        lat: 26.92,
        lng: 75.82,
      },
    ],
  });

  await act(async () => {
    root.render(
      <MedicalHelp
        tripId="trip-1"
        stops={[{ id: "s1", name: "Jaipur", lat: 26.9, lng: 75.8 }]}
      />,
    );
  });

  const trigger = host.querySelector<HTMLButtonElement>("button")!;
  await act(async () => trigger.click());

  const searchBtn = [...document.body.querySelectorAll("button")].find(
    (b) => b.textContent === "Search listings",
  )!;
  await act(async () => searchBtn.click());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(mocks.apiFetch).toHaveBeenCalledTimes(1);

  const telLinks = [...document.body.querySelectorAll('a[href^="tel:"]')].map(
    (a) => a.getAttribute("href"),
  );
  expect(telLinks).toContain("tel:+91 (141) 256-029199");
  expect(telLinks).not.toContain("tel:N/A");
  expect(telLinks).not.toContain("tel:");
});
