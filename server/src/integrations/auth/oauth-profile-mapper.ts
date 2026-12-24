import type { OAuthProfileDto } from "../../services/user/oauth-profile";

/** Map a raw Google OAuth profile into the shared OAuth DTO.
 *
 * `profile` is the object returned by Google's userinfo endpoint.
 * Throws when `sub` is missing or empty. */
export function mapGoogleProfileToDto(profile: unknown): OAuthProfileDto {
  const p = typeof profile === "object" && profile !== null
    ? (profile as Record<string, unknown>)
    : {};
  const sub = stringOrNull(p.sub);
  if (!sub) {
    throw new Error("Google OAuth profile is missing a valid sub claim");
  }
  return {
    provider: "google",
    providerAccountId: sub,
    email: stringOrNull(p.email),
    name: stringOrNull(p.name),
    image: stringOrNull(p.picture) ?? stringOrNull(p.avatar_url) ?? stringOrNull(p.avatar),
  };
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}
