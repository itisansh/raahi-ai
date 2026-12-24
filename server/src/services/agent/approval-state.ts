import type { AgentClientUIMessage } from "../rules/agent";

/**
 * True only when the latest UI message is an assistant turn waiting for the
 * server to execute or conclude a tool approval response. Earlier completed
 * turns may retain `approval` metadata on finished tool parts (e.g.
 * `state: "output-available"`), so scanning the full message list would
 * misclassify subsequent user follow-ups as approval continuations.
 */
export function hasPendingApprovalResponse(
  messages: readonly AgentClientUIMessage[] | undefined,
): boolean {
  const last = messages?.at(-1);
  if (!last || last.role !== "assistant") return false;
  return last.parts.some(
    (part) =>
      typeof part === "object" &&
      part !== null &&
      (part as { state?: unknown }).state === "approval-responded",
  );
}
