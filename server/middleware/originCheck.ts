/**
 * Origin/Referer validation for state-changing API requests
 * (Task 05, M-B5).
 *
 * The session cookie is `SameSite=Lax`, which already blocks cross-site
 * POST cookies in modern browsers — but that is a single mechanism, and
 * this check is the second one. It runs on POST/PUT/PATCH/DELETE under
 * /api/v1 (mounted in server/_core/index.ts, before the routers):
 *
 * - If an `Origin` header is present and its host (scheme + host +
 *   port) does not match the request Host, reject 403. A cross-site
 *   form/fetch always sends Origin, so a forged cross-origin request
 *   is caught here even if the cookie were somehow attached.
 * - Otherwise, if a `Referer` header is present, the same host check
 *   applies to it (covers older clients / same-origin form posts that
 *   send Referer but no Origin).
 * - Requests with neither header (curl, API clients, same-origin form
 *   posts from clients that strip both) are allowed — this is not a
 *   CSRF token, and rejecting header-less requests would break
 *   legitimate non-browser clients.
 * - A present-but-unparseable Origin/Referer fails closed (403).
 * - Safe methods (GET/HEAD/OPTIONS) are never checked: they change no
 *   state, and the health endpoint must stay callable from anywhere.
 *
 * No CORS middleware exists in this app by design (same-origin only);
 * this check makes that posture explicit instead of implicit.
 */
import type { NextFunction, Request, Response } from "express";

const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function headerValue(value: string | string[] | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/** Host (host[:port], lowercased) of a URL string, or null if unparseable. */
function urlHost(raw: string): string | null {
  try {
    return new URL(raw).host.toLowerCase();
  } catch {
    return null;
  }
}

export function originCheck(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!STATE_CHANGING_METHODS.has(req.method)) {
    next();
    return;
  }

  const host =
    typeof req.get === "function"
      ? req.get("host")
      : req.headers.host;
  const expected = typeof host === "string" ? host.toLowerCase() : "";

  const origin = headerValue(req.headers.origin);
  if (origin !== null) {
    const originHost = urlHost(origin);
    if (originHost === null || expected === "" || originHost !== expected) {
      res.status(403).json({ error: "Forbidden: origin mismatch." });
      return;
    }
    next();
    return;
  }

  const referer = headerValue(
    req.headers.referer ?? req.headers.referrer
  );
  if (referer !== null) {
    const refererHost = urlHost(referer);
    if (refererHost === null || expected === "" || refererHost !== expected) {
      res.status(403).json({ error: "Forbidden: origin mismatch." });
      return;
    }
  }

  // No Origin and no Referer: curl / API clients / stripped clients.
  next();
}
