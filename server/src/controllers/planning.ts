import { VoiceError } from "../services/voice/voice-token-service";
import { ExpenseVoiceError } from "../services/expenses/voice-expense";
import { SpeechError } from "../services/voice/spoken-summary";
import { PlanningError, planningRequestSchema } from "../services/planning/contracts";
import { DomainError, NotFoundError } from "../services/rules/shared/errors";
import { ForbiddenError } from "../services/use-cases";
import { z } from "zod";
import type { Container } from "../config/container";
import { ok, fail } from "../controllers/response";
import type { Controller } from "../middleware/web-context";
import { requireUser } from "./helpers";

function planningStreamErrorCode(error: unknown): string {
  if (error instanceof PlanningError) return error.code;
  if (
    error instanceof ForbiddenError ||
    error instanceof DomainError ||
    error instanceof NotFoundError
  ) {
    return error.code;
  }
  return "planning_unavailable";
}

export function createPlanningControllers(container: Container) {
  const { config } = container;
  return {
    issueVoiceToken: async (c) => {
      // CORS alone does not prevent cross-site POSTs to this browser-only endpoint.
      const origin = c.req.header("origin");
      if (!origin || !config.trustedOrigins.includes(origin)) {
        return fail(c, "forbidden_origin", "Origin is not allowed", 403);
      }
      try {
        return ok(c, await container.voiceTokenService.createToken(requireUser(c).id));
      } catch (error) {
        if (!(error instanceof VoiceError)) throw error;
        if (error.code === "voice_rate_limited") c.header("Retry-After", "60");
        return fail(c, error.code, error.message, error.code === "voice_rate_limited" ? 429 : 503);
      }
    },

    previewExpense: async (c) => {
      const { prompt } = z.object({ prompt: z.string().trim().min(3).max(2000) }).strict().parse(await c.req.json().catch(() => null));
      if (!container.voiceExpenseService) return fail(c, "expense_voice_unavailable", "Expense interpretation unavailable", 503);
      try { return ok(c, await container.voiceExpenseService.preview(c.req.param("tripId"), requireUser(c).id, prompt)); }
      catch (error) {
        if (!(error instanceof ExpenseVoiceError)) throw error;
        return fail(c, error.code, "Expense draft could not be interpreted; enter it manually", error.code === "expense_voice_rate_limited" ? 429 : 503);
      }
    },

    summarizeProposal: async (c) => {
      c.header("Cache-Control", "no-store");
      const action = z.enum(["text", "audio"]).parse(c.req.param("action"));
      const { proposalId, language } = z.object({ proposalId: z.string().uuid(), language: z.enum(["en", "hi"]) }).strict().parse(await c.req.json().catch(() => null));
      const service = container.spokenSummaryService;
      if (!service) return fail(c, "speech_unavailable", "Spoken summaries are unavailable", 503);
      try {
        if (action === "text") return ok(c, await service.describe(proposalId, requireUser(c).id, language));
        const audio = await service.speak(proposalId, requireUser(c).id, language, c.req.raw.signal);
        c.header("Content-Type", "audio/mpeg");
        c.header("X-Content-Type-Options", "nosniff");
        return c.body(new Uint8Array(audio).buffer);
      } catch (error) {
        if (!(error instanceof SpeechError)) throw error;
        if (error.code === "speech_rate_limited") c.header("Retry-After", "60");
        return fail(c, error.code, "Spoken summary unavailable; your itinerary is still available as text", error.code === "speech_rate_limited" ? 429 : 503);
      }
    },

    previewPlan: async (c) => {
      const body = await c.req.json().catch(() => null);
      const request = planningRequestSchema.parse(body);
      if (c.req.header("accept")?.includes("application/x-ndjson")) {
        const abort = new AbortController();
        const signal = AbortSignal.any([abort.signal, c.req.raw.signal]);
        const encoder = new TextEncoder();
        let closed = false;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const close = () => {
              if (closed) return;
              closed = true;
              try {
                controller.close();
              } catch {
                // Stream may already be closed or errored after client disconnect.
              }
            };
            const send = (event: unknown) => {
              if (closed || signal.aborted) return;
              try {
                controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
              } catch {
                closed = true;
                abort.abort();
              }
            };
            send({ type: "status", stage: "understanding" });
            void Promise.resolve()
              .then(() => container.planningService.preview(requireUser(c).id, request, {
                signal,
                onReply: (text) => send({ type: "reply", text }),
                onStage: (stage) => send({ type: "status", stage }),
              }))
              .then((result) => send({ type: "result", data: result }))
              .catch((error) => {
                if (!closed && !signal.aborted) {
                  send({ type: "error", code: planningStreamErrorCode(error) });
                }
              })
              .finally(() => { close(); });
          },
          cancel() {
            closed = true;
            abort.abort();
          },
        });
        return new Response(stream, {
          headers: {
            "Content-Type": "application/x-ndjson", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no",
          }
        });
      }
      try {
        return ok(c, await container.planningService.preview(requireUser(c).id, request));
      } catch (error) {
        if (!(error instanceof PlanningError)) throw error;
        if (error.code === "planning_rate_limited" || error.code === "planning_primary_rate_limited") c.header("Retry-After", "60");
        return fail(c, error.code, "Trip preview could not be generated. Please retry.", (error.code === "planning_rate_limited" || error.code === "planning_primary_rate_limited") ? 429 : error.code === "planning_invalid_output" ? 502 : 503);
      }
    },

    approvePlan: async (c) => {
      if (!container.proposalApprovalService) return fail(c, "approval_unavailable", "Proposal saving is unavailable", 503);
      z.object({ confirm: z.literal(true) }).strict().parse(await c.req.json().catch(() => null));
      const id = z.string().uuid().parse(c.req.param("id"));
      const user = requireUser(c);
      return ok(c, await container.proposalApprovalService.approve(id, { id: user.id, name: user.name, image: user.image }));
    }
  } satisfies Record<string, Controller>;
}

