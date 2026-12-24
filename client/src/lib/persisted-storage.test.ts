import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readPersistedValue } from "./persisted-storage";
import { getStoredTheme } from "./theme";

let values: Map<string, string>;
beforeEach(() => {
  values = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

it("reads current raahi keys directly", () => {
  values.set("raahi.theme", "dark");
  expect(getStoredTheme()).toBe("dark");
  expect(readPersistedValue("raahi.journal-preview.v1:owner")).toBeNull();
});

it("does not migrate legacy opentrip keys", () => {
  values.set("opentrip.theme", "dark");
  values.set("opentrip.journal-preview.v1:owner", "legacy journal");
  expect(readPersistedValue("raahi.theme")).toBeNull();
  expect(readPersistedValue("raahi.journal-preview.v1:owner")).toBeNull();
  expect(values.has("raahi.theme")).toBe(false);
});
