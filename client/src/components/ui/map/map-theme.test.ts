import { describe, expect, it } from "vitest";
import { mapStyleUrlForTheme } from "./map-theme";

describe("map theme", () => {
  it("uses the matching CARTO vector style", () => {
    expect(mapStyleUrlForTheme("light")).toContain("positron");
    expect(mapStyleUrlForTheme("dark")).toContain("dark-matter");
  });
});
