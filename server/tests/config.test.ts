import { describe, expect, it } from "vitest";
import { loadConfig, type RawEnv } from "../src/config/env";

const BASE_ENV: RawEnv = {
  BETTER_AUTH_SECRET: "a-secure-test-secret-with-32-characters",
  BASE_URL: "https://api.example.test",
};

describe("loadConfig storage", () => {
  it("trusts the native callback origin by default", () => {
    const config = loadConfig({
      ...BASE_ENV,
      STORAGE_BACKEND: "fs",
      STORAGE_ROOT: "/data/uploads",
    });

    expect(config.trustedOrigins).toEqual([
      "https://api.example.test",
      "raahi://",
    ]);
  });

  it("requires an explicit storage backend", () => {
    expect(() => loadConfig(BASE_ENV)).toThrow("STORAGE_BACKEND is required");
  });

  it("loads filesystem storage from env", () => {
    const config = loadConfig({
      ...BASE_ENV,
      STORAGE_BACKEND: "fs",
      STORAGE_ROOT: "/data/uploads",
    });

    expect(config.storage).toEqual({
      backend: "fs",
      root: "/data/uploads",
      publicUrl: "https://api.example.test/api/uploads",
    });
  });

  it("loads S3-compatible storage from env", () => {
    const config = loadConfig({
      ...BASE_ENV,
      STORAGE_BACKEND: "s3",
      STORAGE_ROOT: "/avatars/",
      STORAGE_PUBLIC_URL: "https://cdn.example.test/files/",
      S3_BUCKET: "raahi",
      S3_REGION: "auto",
      S3_ENDPOINT: "https://storage.example.test",
      S3_ACCESS_KEY_ID: "access-key",
      S3_SECRET_ACCESS_KEY: "secret-key",
      S3_FORCE_PATH_STYLE: "true",
    });

    expect(config.storage).toMatchObject({
      backend: "s3",
      root: "avatars",
      publicUrl: "https://cdn.example.test/files/",
      bucket: "raahi",
      region: "auto",
      forcePathStyle: true,
    });
  });

  it("rejects unknown backends and invalid booleans", () => {
    expect(() => loadConfig({ ...BASE_ENV, STORAGE_BACKEND: "unknown" })).toThrow(
      'STORAGE_BACKEND must be "fs" or "s3"',
    );
    expect(() =>
      loadConfig({
        ...BASE_ENV,
        STORAGE_BACKEND: "s3",
        S3_BUCKET: "raahi",
        S3_REGION: "auto",
        S3_ENDPOINT: "https://example.test",
        S3_ACCESS_KEY_ID: "key",
        S3_SECRET_ACCESS_KEY: "secret",
        S3_FORCE_PATH_STYLE: "yes",
      }),
    ).toThrow('S3_FORCE_PATH_STYLE must be either "true" or "false"');
  });
});

describe("loadConfig email", () => {
  it("defaults to console provider", () => {
    const config = loadConfig({
      ...BASE_ENV,
      STORAGE_BACKEND: "fs",
      STORAGE_ROOT: "/data",
    });
    expect(config.email).toEqual({
      provider: "console",
      from: "Raahi AI <noreply@localhost>",
      resendApiKey: undefined,
    });
  });

  it("loads resend when key and from are set", () => {
    const config = loadConfig({
      ...BASE_ENV,
      STORAGE_BACKEND: "fs",
      STORAGE_ROOT: "/data",
      EMAIL_PROVIDER: "resend",
      EMAIL_FROM: "Raahi AI <noreply@example.test>",
      RESEND_API_KEY: "re_test",
    });
    expect(config.email).toEqual({
      provider: "resend",
      from: "Raahi AI <noreply@example.test>",
      resendApiKey: "re_test",
    });
  });

  it("rejects resend without API key or from", () => {
    expect(() =>
      loadConfig({
        ...BASE_ENV,
        STORAGE_BACKEND: "fs",
        STORAGE_ROOT: "/data",
        EMAIL_PROVIDER: "resend",
        EMAIL_FROM: "Raahi AI <noreply@example.test>",
      }),
    ).toThrow("RESEND_API_KEY is required when EMAIL_PROVIDER=resend");

    expect(() =>
      loadConfig({
        ...BASE_ENV,
        STORAGE_BACKEND: "fs",
        STORAGE_ROOT: "/data",
        EMAIL_PROVIDER: "resend",
        RESEND_API_KEY: "re_test",
      }),
    ).toThrow("EMAIL_FROM is required when EMAIL_PROVIDER=resend");
  });
});

describe("loadConfig street view", () => {
  it("keeps street view disabled unless a provider is selected", () => {
    const config = loadConfig({
      ...BASE_ENV,
      STORAGE_BACKEND: "fs",
      STORAGE_ROOT: "/data",
    });
    expect(config.streetView).toBeNull();
  });

  it("requires a Mapillary token", () => {
    const config = loadConfig({
      ...BASE_ENV,
      STORAGE_BACKEND: "fs",
      STORAGE_ROOT: "/data",
      STREET_VIEW_PROVIDER: "mapillary",
      MAPILLARY_ACCESS_TOKEN: "test-token",
      AI_MODEL: "vision-model",
      AI_API_KEY: "ai-key",
    });
    expect(config.streetView).toEqual({
      provider: "mapillary",
      mapillaryAccessToken: "test-token",
      timeoutMs: 12_000,
    });
    expect(() =>
      loadConfig({
        ...BASE_ENV,
        STORAGE_BACKEND: "fs",
        STORAGE_ROOT: "/data",
        STREET_VIEW_PROVIDER: "mapillary",
      }),
    ).toThrow("MAPILLARY_ACCESS_TOKEN is required");
  });
});

describe("loadConfig observability", () => {
  it("keeps Sentry optional and parses the AI content switch", () => {
    const disabled = loadConfig({
      ...BASE_ENV,
      STORAGE_BACKEND: "fs",
      STORAGE_ROOT: "/data",
    });
    expect(disabled.observability).toEqual({
      sentryDsn: undefined,
      environment: "development",
      release: undefined,
    });

    const enabled = loadConfig({
      ...BASE_ENV,
      STORAGE_BACKEND: "fs",
      STORAGE_ROOT: "/data",
      AI_MODEL: "test-model",
      AI_API_KEY: "test-key",
      AI_TELEMETRY_RECORD_CONTENT: "true",
      SENTRY_DSN: "https://public@example.ingest.sentry.io/1",
      SENTRY_ENVIRONMENT: "staging",
      SENTRY_RELEASE: "abc123",
    });
    expect(enabled.ai?.telemetryRecordContent).toBe(true);
    expect(enabled.observability).toEqual({
      sentryDsn: "https://public@example.ingest.sentry.io/1",
      environment: "staging",
      release: "abc123",
    });
  });
});

describe("free OpenRouter fallback config", () => {
  const env = { ...BASE_ENV, STORAGE_BACKEND: "fs", STORAGE_ROOT: "/tmp/raahi-config-test", AI_MODEL: "gemini-test", AI_API_KEY: "primary-test-key", AI_BASE_URL: "https://generativelanguage.googleapis.com/v1beta/openai/" };
  it("stays disabled without an OpenRouter key", () => expect(loadConfig(env).ai?.fallback).toBeUndefined());
  it("enables the free router with a one-minute cooldown", () => expect(loadConfig({ ...env, OPENROUTER_API_KEY: "fallback-test-key" }).ai?.fallback).toEqual({ apiKey: "fallback-test-key", model: "openrouter/free", cooldownMs: 60000 }));
  it("rejects paid fallback IDs", () => {
    expect(() => loadConfig({ ...env, OPENROUTER_API_KEY: "fallback-test-key", AI_FALLBACK_MODEL: "paid/model" })).toThrow("free");
    expect(() => loadConfig({ ...env, OPENROUTER_API_KEY: "fallback-test-key", AI_FALLBACK_MODEL: "google/gemma-3-27b-it" })).toThrow("free");
    expect(() => loadConfig({ ...env, OPENROUTER_API_KEY: "fallback-test-key", AI_FALLBACK_MODEL: "vendor/free-tier-paid" })).toThrow("free");
    expect(loadConfig({ ...env, OPENROUTER_API_KEY: "fallback-test-key", AI_FALLBACK_MODEL: "google/gemma-3-27b-it:free" }).ai?.fallback?.model).toBe("google/gemma-3-27b-it:free");
  });
  it("rejects invalid cooldowns", () => expect(() => loadConfig({ ...env, OPENROUTER_API_KEY: "fallback-test-key", AI_FALLBACK_COOLDOWN_SECONDS: "0" })).toThrow("between"));
});

describe("loadConfig Google OAuth isolation", () => {
  it("does not fall back to process.env when Google vars are omitted from env", () => {
    const prevId = process.env.GOOGLE_CLIENT_ID;
    const prevSecret = process.env.GOOGLE_CLIENT_SECRET;
    process.env.GOOGLE_CLIENT_ID = "leaked-client-id";
    process.env.GOOGLE_CLIENT_SECRET = "leaked-client-secret";
    try {
      const config = loadConfig({
        ...BASE_ENV,
        STORAGE_BACKEND: "fs",
        STORAGE_ROOT: "/data",
      });
      expect(config.googleOAuth).toBeNull();

      const explicit = loadConfig({
        ...BASE_ENV,
        STORAGE_BACKEND: "fs",
        STORAGE_ROOT: "/data",
        GOOGLE_OAUTH_CLIENT_ID: "env-client-id",
        GOOGLE_OAUTH_CLIENT_SECRET: "env-client-secret",
      });
      expect(explicit.googleOAuth).toEqual({
        clientId: "env-client-id",
        clientSecret: "env-client-secret",
      });
    } finally {
      if (prevId === undefined) delete process.env.GOOGLE_CLIENT_ID;
      else process.env.GOOGLE_CLIENT_ID = prevId;
      if (prevSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
      else process.env.GOOGLE_CLIENT_SECRET = prevSecret;
    }
  });
});
