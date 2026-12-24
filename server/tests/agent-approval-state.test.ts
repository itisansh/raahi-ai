import { describe, expect, it, vi } from "vitest";
import { hasPendingApprovalResponse } from "../src/services/agent/approval-state";
import { createAgentControllers } from "../src/controllers/agent";
import type { Container } from "../src/config/container";
import type { AgentClientUIMessage } from "../src/services/rules/agent";

describe("hasPendingApprovalResponse", () => {
  it("returns false for empty or missing messages", () => {
    expect(hasPendingApprovalResponse(undefined)).toBe(false);
    expect(hasPendingApprovalResponse([])).toBe(false);
  });

  it("returns true when the last message is an assistant turn with approval-responded", () => {
    const messages: AgentClientUIMessage[] = [
      { id: "u1", role: "user", parts: [{ type: "text", text: "Add a stop" }] },
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: "tool-insertStop",
            state: "approval-responded",
            approval: { id: "ap-1", approved: true },
          },
        ],
      },
    ];
    expect(hasPendingApprovalResponse(messages)).toBe(true);
  });

  it("returns false on a follow-up user turn after an approved or denied tool", () => {
    const afterApproved: AgentClientUIMessage[] = [
      { id: "u1", role: "user", parts: [{ type: "text", text: "Add a stop" }] },
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: "tool-insertStop",
            state: "output-available",
            approval: { id: "ap-1", approved: true },
          },
          { type: "text", text: "Added the stop." },
        ],
      },
      { id: "u2", role: "user", parts: [{ type: "text", text: "What next?" }] },
    ];
    const afterDenied: AgentClientUIMessage[] = [
      { id: "u1", role: "user", parts: [{ type: "text", text: "Delete day 2" }] },
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: "tool-deleteDay",
            state: "output-denied",
            approval: { id: "ap-2", approved: false },
          },
          { type: "text", text: "Okay, skipped." },
        ],
      },
      { id: "u2", role: "user", parts: [{ type: "text", text: "Keep day 2 as is" }] },
    ];
    const staleRespondedEarlier: AgentClientUIMessage[] = [
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: "tool-insertStop",
            state: "approval-responded",
            approval: { id: "ap-3", approved: true },
          },
        ],
      },
      { id: "u2", role: "user", parts: [{ type: "text", text: "Follow up" }] },
    ];

    expect(hasPendingApprovalResponse(afterApproved)).toBe(false);
    expect(hasPendingApprovalResponse(afterDenied)).toBe(false);
    expect(hasPendingApprovalResponse(staleRespondedEarlier)).toBe(false);
  });

  it("returns false when the last assistant message is only approval-requested or finished", () => {
    expect(
      hasPendingApprovalResponse([
        {
          id: "a1",
          role: "assistant",
          parts: [
            {
              type: "tool-insertStop",
              state: "approval-requested",
              approval: { id: "ap-1" },
            },
          ],
        },
      ]),
    ).toBe(false);

    expect(
      hasPendingApprovalResponse([
        {
          id: "a1",
          role: "assistant",
          parts: [
            {
              type: "tool-insertStop",
              state: "output-available",
              approval: { id: "ap-1", approved: true },
            },
          ],
        },
      ]),
    ).toBe(false);
  });
});

describe("agent controller streamChat approval handling", () => {
  function makeContext(body: unknown) {
    const headers = new Map<string, string>();
    const vars = new Map<string, unknown>([
      ["user", { id: "user-1" }],
      ["requestId", "req-1"],
    ]);
    return {
      headers,
      req: {
        param: (name: string) => (name === "tripId" ? "trip-1" : undefined),
        json: async () => body,
        query: () => undefined,
      },
      get: (key: string) => vars.get(key),
      set: (key: string, value: unknown) => {
        vars.set(key, value);
      },
      header: (key: string, value: string) => {
        headers.set(key, value);
      },
      json: (payload: unknown, status = 200) =>
        new Response(JSON.stringify(payload), {
          status,
          headers: { "Content-Type": "application/json", ...Object.fromEntries(headers) },
        }),
    };
  }

  it("extracts follow-up user text and sets approvalContinue=false after a completed tool approval", async () => {
    const streamChat = vi.fn(async () => new Response("ok"));
    const controllers = createAgentControllers(
      {
        agentService: { streamChat },
        agentUserLimiter: { consume: async () => true },
        agentTripLimiter: { consume: async () => true },
        trackDeferred: () => {},
      } as unknown as Container,
      { runtime: "node" } as Parameters<typeof createAgentControllers>[1],
    );

    await controllers.streamChat(
      makeContext({
        messages: [
          {
            id: "a1",
            role: "assistant",
            parts: [
              {
                type: "tool-insertStop",
                state: "output-available",
                approval: { id: "ap-1", approved: true },
              },
              { type: "text", text: "Done." },
            ],
          },
          {
            id: "u2",
            role: "user",
            parts: [{ type: "text", text: "Now suggest dinner" }],
          },
        ],
      }) as never,
    );

    expect(streamChat).toHaveBeenCalledWith(
      "trip-1",
      "user-1",
      expect.objectContaining({
        text: "Now suggest dinner",
        clientMessageId: "u2",
        approvalContinue: false,
      }),
      expect.any(Function),
    );
  });

  it("sets approvalContinue=true and text=null for a live approval-responded turn", async () => {
    const streamChat = vi.fn(async () => new Response("ok"));
    const controllers = createAgentControllers(
      {
        agentService: { streamChat },
        agentUserLimiter: { consume: async () => true },
        agentTripLimiter: { consume: async () => true },
        trackDeferred: () => {},
      } as unknown as Container,
      { runtime: "node" } as Parameters<typeof createAgentControllers>[1],
    );

    await controllers.streamChat(
      makeContext({
        messages: [
          {
            id: "u1",
            role: "user",
            parts: [{ type: "text", text: "Add Amber Fort" }],
          },
          {
            id: "a1",
            role: "assistant",
            parts: [
              {
                type: "tool-insertStop",
                state: "approval-responded",
                approval: { id: "ap-1", approved: true },
              },
            ],
          },
        ],
      }) as never,
    );

    expect(streamChat).toHaveBeenCalledWith(
      "trip-1",
      "user-1",
      expect.objectContaining({
        text: null,
        clientMessageId: undefined,
        approvalContinue: true,
      }),
      expect.any(Function),
    );
  });

  it("returns 429 with Retry-After when agentUserLimiter rejects postMessage or streamChat", async () => {
    const postMessage = vi.fn();
    const streamChat = vi.fn();
    const agentUserLimiter = { consume: vi.fn(async () => false) };
    const agentTripLimiter = { consume: vi.fn(async () => true) };
    const controllers = createAgentControllers(
      {
        agentService: { postMessage, streamChat },
        agentUserLimiter,
        agentTripLimiter,
        trackDeferred: () => {},
      } as unknown as Container,
      { runtime: "node" } as Parameters<typeof createAgentControllers>[1],
    );

    const postRes = await controllers.postMessage(makeContext({ text: "hello" }) as never);
    expect(postRes.status).toBe(429);
    expect(postRes.headers.get("Retry-After")).toBe("60");
    expect(await postRes.json()).toMatchObject({ error: { code: "agent_rate_limited" } });

    const streamRes = await controllers.streamChat(makeContext({ messages: [] }) as never);
    expect(streamRes.status).toBe(429);
    expect(streamRes.headers.get("Retry-After")).toBe("60");
    expect(agentUserLimiter.consume).toHaveBeenCalledWith("user-1");
    expect(agentTripLimiter.consume).not.toHaveBeenCalled();
    expect(postMessage).not.toHaveBeenCalled();
    expect(streamChat).not.toHaveBeenCalled();
  });

  it("returns 429 with Retry-After when agentTripLimiter rejects postMessage or streamChat", async () => {
    const postMessage = vi.fn();
    const streamChat = vi.fn();
    const agentUserLimiter = { consume: vi.fn(async () => true) };
    const agentTripLimiter = { consume: vi.fn(async () => false) };
    const controllers = createAgentControllers(
      {
        agentService: { postMessage, streamChat },
        agentUserLimiter,
        agentTripLimiter,
        trackDeferred: () => {},
      } as unknown as Container,
      { runtime: "node" } as Parameters<typeof createAgentControllers>[1],
    );

    const postRes = await controllers.postMessage(makeContext({ text: "hello" }) as never);
    expect(postRes.status).toBe(429);
    expect(postRes.headers.get("Retry-After")).toBe("60");
    expect(await postRes.json()).toMatchObject({ error: { code: "agent_rate_limited" } });

    const streamRes = await controllers.streamChat(makeContext({ messages: [] }) as never);
    expect(streamRes.status).toBe(429);
    expect(streamRes.headers.get("Retry-After")).toBe("60");
    expect(agentTripLimiter.consume).toHaveBeenCalledWith("trip-1");
    expect(postMessage).not.toHaveBeenCalled();
    expect(streamChat).not.toHaveBeenCalled();
  });
});
