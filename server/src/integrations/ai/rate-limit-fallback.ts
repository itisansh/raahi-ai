import { logger } from "../observability";

/** Compatible-provider failover occurs before a response stream starts, so partial
 * replies and already emitted tool calls are never replayed on another model. */
export interface FreeFallbackConfig { apiKey: string; model: string; cooldownMs: number; }

function logFallbackModel(response: Response, configuredModel: string): void {
  if (!response.ok) return;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) return;
  void response
    .clone()
    .json()
    .then((payload: unknown) => {
      const resolvedModel =
        payload && typeof payload === "object" && typeof (payload as { model?: unknown }).model === "string"
          ? (payload as { model: string }).model
          : null;
      if (!resolvedModel) return;
      logger.info("ai.fallback.openrouter_model", {
        configuredModel,
        resolvedModel,
      });
    })
    .catch(() => {
      // Best-effort observability; never affect the caller's response.
    });
}

function isFreeOpenRouterModel(model: string): boolean {
  return model === "openrouter/free" || model.endsWith(":free");
}

function adaptFallbackBody(body: Record<string, unknown>, model: string): Record<string, unknown> {
  const next: Record<string, unknown> = { ...body, model };
  if (body.response_format != null) {
    // Disable reasoning on OpenRouter structured/JSON fallback calls so free
    // thinking models do not exhaust maxOutputTokens before emitting JSON.
    next.reasoning = { enabled: false };
  }
  const responseFormat = body.response_format as
    | { type?: unknown; json_schema?: { schema?: unknown } }
    | undefined;
  if (!isFreeOpenRouterModel(model) || responseFormat?.type !== "json_schema") {
    return next;
  }
  next.response_format = { type: "json_object" };
  const schema = responseFormat.json_schema?.schema;
  if (schema && Array.isArray(body.messages)) {
    const schemaInstruction = `Respond with valid JSON matching this schema:\n${JSON.stringify(schema)}`;
    const messages = body.messages.map((msg) =>
      msg && typeof msg === "object" ? { ...(msg as Record<string, unknown>) } : msg,
    );
    const first = messages[0] as Record<string, unknown> | undefined;
    if (first && first.role === "system" && typeof first.content === "string") {
      first.content = `${first.content}\n\n${schemaInstruction}`;
    } else {
      messages.unshift({ role: "system", content: schemaInstruction });
    }
    next.messages = messages;
  }
  return next;
}

export function createRateLimitFallbackFetch(config: FreeFallbackConfig, request: typeof fetch = fetch, now = Date.now): typeof fetch {
  let retryPrimaryAt = 0;
  let probing = false;
  const fallback = async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const original = new Request(input, init);
    const body = JSON.parse(await original.text()) as Record<string, unknown>;
    const headers = new Headers({ "Content-Type": "application/json", Authorization: `Bearer ${config.apiKey}` });
    const response = await request("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST", headers, body: JSON.stringify(adaptFallbackBody(body, config.model)), signal: original.signal,
    });
    logFallbackModel(response, config.model);
    return response;
  };
  return async (input, init) => {
    if (init?.signal?.aborted) throw init.signal.reason;
    if (now() < retryPrimaryAt || probing) return fallback(input, init);
    const isProbe = retryPrimaryAt > 0;
    if (isProbe) probing = true;
    // Clone once: both requests need their own unconsumed body and cancellation.
    const original = new Request(input, init);
    try {
      const response = await request(original.clone());
      if (response.status !== 429 && response.status !== 503) {
        if (response.ok) retryPrimaryAt = 0;
        return response;
      }
      const retryAfter = response.headers.get("retry-after");
      const seconds = retryAfter == null ? NaN : Number(retryAfter);
      const headerDelay = Number.isFinite(seconds) ? seconds * 1000 : retryAfter ? Date.parse(retryAfter) - now() : 0;
      retryPrimaryAt = now() + Math.max(config.cooldownMs, Number.isFinite(headerDelay) ? headerDelay : 0);
      await response.body?.cancel();
      return fallback(original);
    } catch (error) {
      if (init?.signal?.aborted) throw error;
      return fallback(original);
    } finally { if (isProbe) probing = false; }
  };
}
