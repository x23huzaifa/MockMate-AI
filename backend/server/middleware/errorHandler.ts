/**
 * Central error-handling middleware (Task 05, M-B14).
 *
 * Registered LAST in server/_core/index.ts — after every router and
 * after the SPA fallback — so it catches whatever escapes the route
 * handlers: multer errors forwarded with `next(err)`, the Vite
 * fallback's `next(err)`, and any error from middleware registered
 * before it.
 *
 * - Logs the full error server-side (console.error) — operators still
 *   get the stack trace in the server log.
 * - Always returns the generic JSON `{ error: "Internal server error." }`
 *   with a 500 — no stack traces, no SQL text, no library internals
 *   ever reach the client (Express's default handler would return a
 *   stack trace when NODE_ENV is not "production").
 * - If headers were already sent, delegates to Express's default
 *   handler via next(err) (there is nothing safe left to send).
 *
 * This does NOT replace `server/middleware/asyncHandler.ts`: wrapped
 * routes still map their own errors first (AI 503s, generic 500s).
 * This handler is the backstop for the paths asyncHandler never sees.
 */
import type { NextFunction, Request, Response } from "express";

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  next: NextFunction
): void {
  console.error("[api] Unhandled error:", err);
  if (res.headersSent) {
    next(err);
    return;
  }
  res.status(500).json({ error: "Internal server error." });
}
