import { describe, expect, it } from "vitest";
import { resolveInitialAvatar } from "../src/services/user/user-initializer";
import { mapGoogleProfileToDto } from "../src/integrations/auth/oauth-profile-mapper";

describe("resolveInitialAvatar", () => {
  it("uses the OAuth profile image when present", () => {
    const url = resolveInitialAvatar(
      {
        provider: "google",
        providerAccountId: "123",
        email: "a@example.com",
        name: "A",
        image: "https://example.com/avatar.png",
      },
      "seed",
    );
    expect(url).toBe("https://example.com/avatar.png");
  });

  it("generates a static gradient avatar when the OAuth image is missing", () => {
    const url = resolveInitialAvatar(
      {
        provider: "google",
        providerAccountId: "123",
        email: "a@example.com",
        name: "A",
        image: null,
      },
      "seed",
    );
    expect(url.startsWith("data:image/svg+xml")).toBe(true);
  });

  it("generates a deterministic gradient avatar for email sign-ups", () => {
    const first = resolveInitialAvatar(null, "seed");
    const second = resolveInitialAvatar(null, "seed");
    expect(first.startsWith("data:image/svg+xml")).toBe(true);
    expect(first).toBe(second);
  });
});

describe("mapGoogleProfileToDto", () => {
  it("normalizes a Google userinfo profile into the OAuth DTO", () => {
    const dto = mapGoogleProfileToDto({
      sub: "123",
      email: "ada@example.com",
      name: "Ada Lovelace",
      picture: "https://example.com/ada.png",
    });

    expect(dto).toEqual({
      provider: "google",
      providerAccountId: "123",
      email: "ada@example.com",
      name: "Ada Lovelace",
      image: "https://example.com/ada.png",
    });
  });

  it("treats missing or non-string optional fields as null when sub is valid", () => {
    const dto = mapGoogleProfileToDto({
      sub: "123",
      picture: "",
    });

    expect(dto.provider).toBe("google");
    expect(dto.providerAccountId).toBe("123");
    expect(dto.email).toBeNull();
    expect(dto.name).toBeNull();
    expect(dto.image).toBeNull();
  });

  it("rejects profiles with missing, empty, or non-string sub", () => {
    expect(() => mapGoogleProfileToDto({ sub: 123 })).toThrow(/sub/i);
    expect(() => mapGoogleProfileToDto({ sub: "" })).toThrow(/sub/i);
    expect(() => mapGoogleProfileToDto({ sub: "   " })).toThrow(/sub/i);
    expect(() => mapGoogleProfileToDto({})).toThrow(/sub/i);
    expect(() => mapGoogleProfileToDto(null)).toThrow(/sub/i);
  });
});
