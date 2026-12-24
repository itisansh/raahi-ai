import { expect, it, vi } from "vitest";
import { createRateLimitFallbackFetch } from "../src/integrations/ai/rate-limit-fallback";
const config = { apiKey: "fallback-test-key", model: "openrouter/free", cooldownMs: 60000 };
const input = () => new Request("https://primary.example/v1/chat/completions", { method: "POST", headers: { Authorization: "Bearer primary-test-key", "content-type": "application/json" }, body: JSON.stringify({ model: "gemini", messages: [{ role: "user", content: "Trip context" }], stream: true, tools: [{ type: "function" }] }) });
it("fails over on 429, preserves context and tools, and returns to primary after cooldown", async () => {
  let time = 0;
  const calls: Request[] = [];
  const transport = vi.fn<typeof fetch>(async (url, options) => {
    const req = new Request(url, options); calls.push(req);
    return calls.length === 1 ? new Response("limit", { status: 429, headers: { "retry-after": "120" } }) : Response.json({ ok: true });
  });
  const routed = createRateLimitFallbackFetch(config, transport, () => time);
  expect((await routed(input())).status).toBe(200);
  expect(calls[1]!.url).toBe("https://openrouter.ai/api/v1/chat/completions");
  expect(calls[1]!.headers.get("authorization")).toBe("Bearer fallback-test-key");
  expect(await calls[1]!.json()).toMatchObject({ model: "openrouter/free", messages: [{ content: "Trip context" }], stream: true, tools: [{ type: "function" }] });
  time = 60001; await routed(input()); expect(calls[2]!.url).toContain("openrouter.ai");
  time = 120001; await routed(input()); expect(calls[3]!.url).toContain("primary.example");
  await routed(input()); expect(calls[4]!.url).toContain("primary.example");
});
it.each([400, 401, 403, 500])("does not hide non-rate-limit errors (%s)", async status => {
  const transport = vi.fn<typeof fetch>(async () => new Response("error", { status }));
  expect((await createRateLimitFallbackFetch(config, transport)(input())).status).toBe(status);
  expect(transport).toHaveBeenCalledTimes(1);
});
it("propagates fallback limits without a retry loop", async () => {
  const transport = vi.fn<typeof fetch>(async () => new Response("limit", { status: 429 }));
  expect((await createRateLimitFallbackFetch(config, transport)(input())).status).toBe(429);
  expect(transport).toHaveBeenCalledTimes(2);
});
it("does not replay an already-started stream", async () => {
  const transport = vi.fn<typeof fetch>(async () => new Response('data: {"error":"quota"}\n\n', { headers: { "content-type": "text/event-stream" } }));
  const response = await createRateLimitFallbackFetch(config, transport)(input());
  expect(await response.text()).toContain("quota"); expect(transport).toHaveBeenCalledTimes(1);
});
it("preserves cancellation without calling providers", async () => {
  const controller = new AbortController(); controller.abort();
  const transport = vi.fn<typeof fetch>();
  await expect(createRateLimitFallbackFetch(config, transport)(input(), { signal: controller.signal })).rejects.toBeDefined();
  expect(transport).not.toHaveBeenCalled();
});
it("allows only one primary probe while other requests use fallback", async () => {
  let time = 0; let release!: (response: Response) => void; let primaryCalls = 0;
  const transport = vi.fn<typeof fetch>(async (url, options) => {
    const req = new Request(url, options);
    if (req.url.includes("openrouter.ai")) return Response.json({ ok: true });
    primaryCalls++;
    if (primaryCalls === 1) return new Response("limit", { status: 429 });
    return new Promise<Response>(resolve => { release = resolve; });
  });
  const routed = createRateLimitFallbackFetch(config, transport, () => time);
  await routed(input()); time = 60001;
  const probe = routed(input());
  await routed(input()); expect(primaryCalls).toBe(2);
  release(Response.json({ ok: true })); await probe;
});

it("downgrades json_schema to json_object and preserves schema instructions for free OpenRouter models", async () => {
  const schema = {
    type: "object",
    properties: { origin: { type: "string" } },
    required: ["origin"],
  };
  const schemaInput = () =>
    new Request("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer primary-test-key", "content-type": "application/json" },
      body: JSON.stringify({
        model: "gemini-2.5-flash",
        messages: [
          { role: "system", content: "Extract travel intent." },
          { role: "user", content: "Delhi to Goa" },
        ],
        response_format: { type: "json_schema", json_schema: { name: "intent", schema } },
      }),
    });

  const calls: Request[] = [];
  const transport = vi.fn<typeof fetch>(async (url, options) => {
    const req = new Request(url, options);
    calls.push(req);
    return calls.length === 1
      ? new Response("limit", { status: 429 })
      : Response.json({ ok: true });
  });
  const routed = createRateLimitFallbackFetch(
    { apiKey: "fallback-test-key", model: "meta-llama/llama-3.3-70b-instruct:free", cooldownMs: 60000 },
    transport,
  );
  expect((await routed(schemaInput())).status).toBe(200);
  const body = (await calls[1]!.json()) as {
    model: string;
    response_format: { type: string };
    reasoning?: { enabled: boolean };
    messages: Array<{ role: string; content: string }>;
  };
  expect(body.model).toBe("meta-llama/llama-3.3-70b-instruct:free");
  expect(body.response_format).toEqual({ type: "json_object" });
  expect(body.reasoning).toEqual({ enabled: false });
  expect(body.messages[0]?.role).toBe("system");
  expect(body.messages[0]?.content).toContain("Extract travel intent.");
  expect(body.messages[0]?.content).toContain('"origin"');
});

it("disables reasoning when forwarding json_object response_format and leaves normal chat untouched", async () => {
  const jsonInput = () =>
    new Request("https://primary.example/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer primary-test-key", "content-type": "application/json" },
      body: JSON.stringify({
        model: "gemini",
        messages: [{ role: "user", content: "Extract intent" }],
        response_format: { type: "json_object" },
      }),
    });
  const calls: Request[] = [];
  const transport = vi.fn<typeof fetch>(async (url, options) => {
    const req = new Request(url, options);
    calls.push(req);
    return calls.length === 1
      ? new Response("limit", { status: 429 })
      : Response.json({ ok: true });
  });
  const routed = createRateLimitFallbackFetch(
    { apiKey: "fallback-test-key", model: "google/gemma-4-26b-a4b-it:free", cooldownMs: 60000 },
    transport,
  );
  expect((await routed(jsonInput())).status).toBe(200);
  const jsonBody = (await calls[1]!.json()) as {
    response_format: { type: string };
    reasoning?: { enabled: boolean };
  };
  expect(jsonBody.response_format).toEqual({ type: "json_object" });
  expect(jsonBody.reasoning).toEqual({ enabled: false });

  expect((await routed(input())).status).toBe(200);
  const chatBody = (await calls[2]!.json()) as { reasoning?: { enabled: boolean } };
  expect(chatBody.reasoning).toBeUndefined();
});

it("keeps json_schema untouched when fallback model is not a free OpenRouter route", async () => {
  const schemaInput = () =>
    new Request("https://primary.example/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer primary-test-key", "content-type": "application/json" },
      body: JSON.stringify({
        model: "gemini",
        messages: [{ role: "user", content: "Delhi to Goa" }],
        response_format: {
          type: "json_schema",
          json_schema: { name: "intent", schema: { type: "object" } },
        },
      }),
    });
  const calls: Request[] = [];
  const transport = vi.fn<typeof fetch>(async (url, options) => {
    const req = new Request(url, options);
    calls.push(req);
    return calls.length === 1
      ? new Response("limit", { status: 429 })
      : Response.json({ ok: true });
  });
  const routed = createRateLimitFallbackFetch(
    { apiKey: "fallback-test-key", model: "openai/gpt-4o-mini", cooldownMs: 60000 },
    transport,
  );
  expect((await routed(schemaInput())).status).toBe(200);
  const body = (await calls[1]!.json()) as { response_format: { type: string } };
  expect(body.response_format.type).toBe("json_schema");
});

it("logs the resolved OpenRouter fallback model from a JSON response without consuming the caller body", async () => {
  const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
  try {
    const calls: Request[] = [];
    const transport = vi.fn<typeof fetch>(async (url, options) => {
      calls.push(new Request(url, options));
      return calls.length === 1
        ? new Response("limit", { status: 429 })
        : Response.json({ id: "gen-1", model: "nvidia/nemotron-3.5-super-vl:free", choices: [] });
    });
    const routed = createRateLimitFallbackFetch(config, transport);
    const response = await routed(input());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      id: "gen-1",
      model: "nvidia/nemotron-3.5-super-vl:free",
      choices: [],
    });
    await vi.waitFor(() => {
      expect(infoSpy).toHaveBeenCalledTimes(1);
    });
    const logged = JSON.parse(String(infoSpy.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(logged).toMatchObject({
      level: "info",
      event: "ai.fallback.openrouter_model",
      configuredModel: "openrouter/free",
      resolvedModel: "nvidia/nemotron-3.5-super-vl:free",
    });
  } finally {
    infoSpy.mockRestore();
  }
});

it("skips fallback model body cloning for streaming SSE responses", async () => {
  const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
  try {
    let calls = 0;
    const sse = new Response('data: {"model":"should-not-log"}\n\n', {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
    const cloneSpy = vi.spyOn(sse, "clone");
    const transport = vi.fn<typeof fetch>(async () => {
      calls += 1;
      return calls === 1 ? new Response("limit", { status: 429 }) : sse;
    });
    const response = await createRateLimitFallbackFetch(config, transport)(input());
    expect(response.status).toBe(200);
    expect(cloneSpy).not.toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();
    expect(await response.text()).toContain("should-not-log");
  } finally {
    infoSpy.mockRestore();
  }
});
