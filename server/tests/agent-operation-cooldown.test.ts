import { describe, expect, it, vi } from "vitest";
import { AgentService } from "../src/services/agent/agent-service";
import type {
  AgentModel,
  AgentSessionRepository,
  OperationEvent,
} from "../src/services/rules/agent";
import type { Trip, TripRepository } from "../src/services/rules/trip";
import type { StreetViewGroundingService } from "../src/services/agent/street-view-grounding-service";

function makeTrip(id: string): Trip {
  return {
    id,
    toSnapshot: () => ({ id, version: 1 }),
  } as unknown as Trip;
}

function makeEvent(tripId: string, summary: string): OperationEvent {
  return {
    tripId,
    actorUserId: "user-1",
    actorName: "User One",
    operation: "stop.update",
    summary,
    details: {},
  };
}

describe("AgentService evaluateOperation cooldown", () => {
  it("runs at most one evaluateOperation per trip within 45s while allowing other trips and expiring cleanly", async () => {
    let now = 100_000;
    const trips = new Map<string, Trip>([
      ["trip-a", makeTrip("trip-a")],
      ["trip-b", makeTrip("trip-b")],
    ]);
    const tripRepo = {
      findById: vi.fn(async (id: string) => trips.get(id) ?? null),
    } as unknown as TripRepository;

    const appendMessage = vi.fn(async (msg: Record<string, unknown>) => ({
      ...msg,
      seq: 1,
      createdAt: new Date(now).toISOString(),
    }));
    const sessionRepo = {
      appendMessage,
      listMessages: vi.fn(async () => []),
    } as unknown as AgentSessionRepository;

    const evaluateOperation = vi.fn(async () => ({
      shouldNotify: false,
      severity: "info" as const,
      confidence: 0,
      reason: "",
      suggestion: "",
      pendingPatch: null,
      expiresInMinutes: null,
    }));
    const model = { evaluateOperation } as unknown as AgentModel;
    const grounding = {} as unknown as StreetViewGroundingService;

    const service = new AgentService(tripRepo, sessionRepo, model, grounding, {
      proactiveThreshold: 0.7,
      now: () => now,
    });

    const deferred: Promise<void>[] = [];
    const defer = (task: Promise<void>) => {
      deferred.push(task);
    };

    await service.recordOperation(makeEvent("trip-a", "Edited stop 1"), defer);
    now += 10_000;
    await service.recordOperation(makeEvent("trip-a", "Edited stop 2"), defer);
    now += 34_999;
    await service.recordOperation(makeEvent("trip-a", "Edited stop 3"), defer);
    // Different trip is unaffected by trip-a's cooldown.
    await service.recordOperation(makeEvent("trip-b", "Edited stop 1 on B"), defer);

    await Promise.all(deferred);
    expect(appendMessage).toHaveBeenCalledTimes(4);
    expect(evaluateOperation).toHaveBeenCalledTimes(2);
    expect(evaluateOperation).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ event: expect.objectContaining({ tripId: "trip-a", summary: "Edited stop 1" }) }),
    );
    expect(evaluateOperation).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ event: expect.objectContaining({ tripId: "trip-b", summary: "Edited stop 1 on B" }) }),
    );

    // Exactly 45s after trip-a's first evaluation, trip-a can evaluate again.
    now = 145_000;
    await service.recordOperation(makeEvent("trip-a", "Edited stop 4"), defer);
    await Promise.all(deferred);
    expect(evaluateOperation).toHaveBeenCalledTimes(3);
    expect(evaluateOperation).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ event: expect.objectContaining({ tripId: "trip-a", summary: "Edited stop 4" }) }),
    );
  });
});
