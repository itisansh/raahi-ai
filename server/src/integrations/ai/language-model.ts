import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import type { AiConfig } from "../../config/env";
import { createRateLimitFallbackFetch } from "./rate-limit-fallback";

/** MiniMax Anthropic-compatible API prefix.
 * `@ai-sdk/anthropic` appends `/messages`, so this must include `/v1`
 * (same as vercel-minimax-ai-provider default `…/anthropic/v1`). */
const MINIMAX_ANTHROPIC_BASE_URL = "https://api.minimaxi.com/anthropic/v1";

export interface AgentLanguageModelOptions {
  allowFallback?: boolean;
}

export function isMiniMaxProvider(provider: string): boolean {
  return provider.trim().toLowerCase() === "minimax";
}

/** MiniMax-M3 defaults thinking off; adaptive enables separate thinking blocks. */
export function isMiniMaxM3(model: string): boolean {
  return /^minimax-m3\b/i.test(model.trim());
}

/**
 * Normalize MiniMax Anthropic base URL for `@ai-sdk/anthropic`.
 * Accepts `…/anthropic` (Anthropic SDK style) or `…/anthropic/v1` (AI SDK style).
 */
function resolveMiniMaxAnthropicBaseUrl(baseUrl: string | null): string {
  const raw = (baseUrl ?? MINIMAX_ANTHROPIC_BASE_URL).replace(/\/+$/, "");
  if (raw.endsWith("/v1")) return raw;
  if (raw.endsWith("/anthropic")) return `${raw}/v1`;
  return raw;
}

const fallbackTransports = new WeakMap<AiConfig, typeof fetch>();

/** Build the LanguageModel for the configured provider. */
export function createAgentLanguageModel(
  config: AiConfig,
  options: AgentLanguageModelOptions = {},
): LanguageModel {
  if (isMiniMaxProvider(config.provider)) {
    // AI SDK community MiniMax provider defaults to Anthropic-compatible
    // `…/anthropic/v1` so thinking streams as distinct reasoning parts.
    // https://ai-sdk.dev/providers/community-providers/minimax
    const anthropic = createAnthropic({
      apiKey: config.apiKey,
      baseURL: resolveMiniMaxAnthropicBaseUrl(config.baseUrl),
    });
    return anthropic(config.model);
  }
  if (config.baseUrl) {
    if (options.allowFallback && config.fallback && !fallbackTransports.has(config)) {
      fallbackTransports.set(config, createRateLimitFallbackFetch(config.fallback));
    }
    const provider = createOpenAICompatible({
      name: config.provider,
      fetch: options.allowFallback ? fallbackTransports.get(config) : undefined,
      baseURL: config.baseUrl,
      apiKey: config.apiKey,
      // Google's compatible API accepts JSON Schema. Without this flag the
      // generic adapter drops the schema and requests unconstrained JSON.
      supportsStructuredOutputs:
        new URL(config.baseUrl).hostname === "generativelanguage.googleapis.com",
    });
    return provider(config.model);
  }
  const openai = createOpenAI({ apiKey: config.apiKey });
  return openai(config.model);
}
