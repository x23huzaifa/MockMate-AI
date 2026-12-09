/**
 * Security headers (no new dependencies — helmet not needed).
 *
 * - X-Content-Type-Options: nosniff — blocks MIME-sniffing of responses.
 * - X-Frame-Options: DENY — the app is never meant to be framed.
 * - Referrer-Policy: no-referrer — never leak the session-bearing origin.
 * - Content-Security-Policy (Task 05, M-B4) — see the `unsafe-inline`
 *   note below; the policy is deliberately same-origin only.
 * - Strict-Transport-Security (Task 05, M-B4) — production only: the
 *   app is served over a public Cloudflare Tunnel URL in production,
 *   but local dev is plain HTTP, where HSTS would be wrong (and a
 *   localhost HSTS entry would break the dev server).
 * - Permissions-Policy (Task 05, M-B4) — camera, geolocation and
 *   payment are disabled. Microphone is deliberately NOT disabled:
 *   the app uses the browser microphone via the Web Speech API for
 *   voice answers (client/src/lib/voice.ts), so disabling it would
 *   break a shipped feature; the mic is only ever started by an
 *   explicit user action in the interview runner.
 *
 * Why `script-src 'self' 'unsafe-inline'` (NOT a nonce/hash):
 * `index.html` runs a small inline pre-paint script that applies the
 * stored/OS theme before React mounts (no flash of the wrong theme),
 * and the Vite client uses inline `style` attributes throughout.
 * A nonce would require the server to rewrite index.html per request
 * and touch every inline style; `unsafe-inline` keeps the policy
 * honest about what the app actually does while still blocking
 * external scripts, plugins and framing. No external script, font or
 * image source is ever loaded, so `default-src 'self'` plus the
 * `data:` allowance for the inline-SVG favicon is the whole policy.
 *
 * Applied to every response (API + client) in server/_core/index.ts.
 */
import type { NextFunction, Request, Response } from "express";

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join("; ");

/** HSTS is production-only — never send it over plain-HTTP local dev. */
function isProduction(): boolean {
  // Read per request (not at import) so tests can flip NODE_ENV and so
  // this middleware never pulls in env validation (server/_core/env.ts
  // throws without DATABASE_URL/JWT_SECRET, which unit tests must not
  // require).
  return process.env.NODE_ENV === "production";
}

export function securityHeaders(
  _req: Request,
  res: Response,
  next: NextFunction
): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Content-Security-Policy", CSP);
  if (isProduction()) {
    res.setHeader(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains"
    );
  }
  res.setHeader(
    "Permissions-Policy",
    "camera=(), geolocation=(), payment=()"
  );
  next();
}
