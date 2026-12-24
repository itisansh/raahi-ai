import type { RequestHandler } from "express";
import { contextFor, sendResponse } from "./web-context";
import { fail } from "../controllers/response";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function cors(origins: readonly string[]): RequestHandler {
  return (req, res, next) => {
    const origin = req.get("origin");
    if (origin && origins.includes(origin)) res.setHeader("Access-Control-Allow-Origin", origin);
    res.vary("Origin");
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Expose-Headers", "x-request-id,x-agent-turn-id");
    if (req.method === "OPTIONS") {
      res.setHeader("Access-Control-Allow-Methods", "GET,HEAD,PUT,POST,DELETE,PATCH");
      const headers = req.get("access-control-request-headers");
      if (headers) res.setHeader("Access-Control-Allow-Headers", headers);
      res.status(204).end();
      return;
    }
    next();
  };
}

/**
 * Reject cross-site mutating requests relying on ambient cookies without a
 * trusted Origin header, and reject untrusted Origin headers on mutations.
 * Bearer-token clients and Better Auth's own endpoints are exempted.
 */
export function csrfOrigin(origins: readonly string[]): RequestHandler {
  return async (req, res, next) => {
    if (SAFE_METHODS.has(req.method) || req.path.startsWith("/api/auth/")) {
      next();
      return;
    }
    const authHeader = req.get("authorization");
    if (authHeader && /^Bearer\s+\S+/i.test(authHeader)) {
      next();
      return;
    }
    const origin = req.get("origin");
    const hasCookie = Boolean(req.get("cookie"));
    if ((hasCookie && (!origin || !origins.includes(origin))) || (origin && !origins.includes(origin))) {
      const context = contextFor(res);
      await sendResponse(
        context,
        fail(context, "forbidden_origin", "Origin is not allowed", 403),
        res,
      );
      return;
    }
    next();
  };
}
