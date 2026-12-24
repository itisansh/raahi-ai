import { describe, expect, it } from "vitest";
import { Socket } from "node:net";
import { createNodeRateLimitStorage, createSplitNodeRateLimitStorage } from "../src/integrations/auth/node-rate-limit-storage";
import { nodeRequestHeaders } from "../src/middleware/web-context";
import { createRateLimiter, createVoiceTokenLimiter } from "../src/integrations/voice/voice-token-limiter";

describe("single-process Node rate limits", () => {
  it("admits exactly the allowed number of simultaneous calls and resets on expiry", async () => {
    let time = 0; const storage = createNodeRateLimitStorage(() => time);
    const rule = { max: 5, window: 60 };
    const results = await Promise.all(Array.from({ length: 20 }, () => storage.consume("user", rule)));
    expect(results.filter(r => r.allowed)).toHaveLength(5);
    time = 59_001;
    expect(await storage.consume("user", rule)).toEqual({ allowed: false, retryAfter: 1 });
    time = 60_000;
    expect((await storage.consume("user", rule)).allowed).toBe(true);
  });
  it("bounds memory without evicting active counters and isolates provider namespaces", async () => {
    let time = 0; const storage = createNodeRateLimitStorage(() => time, 2);
    const voice = createVoiceTokenLimiter(storage, () => time, "voice");
    const planning = createVoiceTokenLimiter(storage, () => time, "planning");
    for (let i = 0; i < 5; i++) expect(await voice.consume("user")).toBe(true);
    expect(await voice.consume("user")).toBe(false);
    expect(await planning.consume("user")).toBe(true);
    expect((await storage.consume("new", { max: 1, window: 1 })).allowed).toBe(false);
    time = 60_000;
    expect((await storage.consume("new", { max: 1, window: 1 })).allowed).toBe(true);
  });
  it("isolates auth IP buckets from authenticated feature buckets", async () => {
    let time = 0;
    const { auth, features } = createSplitNodeRateLimitStorage(() => time, 2, 2);
    const agentUser = createRateLimiter(features, "agent-user", { maxRequests: 10, windowMs: 60_000, now: () => time });
    const weather = createRateLimiter(features, "weather", { maxRequests: 30, windowMs: 60_000, now: () => time });

    expect((await auth.consume("1.2.3.4:/sign-in/email", { max: 5, window: 60 })).allowed).toBe(true);
    expect((await auth.consume("5.6.7.8:/sign-in/email", { max: 5, window: 60 })).allowed).toBe(true);
    expect((await auth.consume("9.10.11.12:/sign-in/email", { max: 5, window: 60 })).allowed).toBe(false);

    expect(await agentUser.consume("user-1")).toBe(true);
    expect(await weather.consume("user-1")).toBe(true);

    time = 60_000;
    expect((await auth.consume("9.10.11.12:/sign-in/email", { max: 5, window: 60 })).allowed).toBe(true);
  });
  it("overwrites spoofed client addresses and removes them when the socket has none", () => {
    const socket = new Socket();
    const headers = { "x-raahi-client-ip": "spoof", "x-forwarded-for": "spoof" };
    expect(nodeRequestHeaders({ socket, headers }).has("x-raahi-client-ip")).toBe(false);
    Object.defineProperty(socket, "remoteAddress", { value: "127.0.0.1" });
    expect(nodeRequestHeaders({ socket, headers }).get("x-raahi-client-ip")).toBe("127.0.0.1");
    socket.destroy();
  });
});
