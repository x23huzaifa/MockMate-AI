/**
 * Environment validation — runs at server startup.
 *
 * CRITICAL RULE: every required variable is validated here with a CLEAR error
 * that names the missing variable. NEVER use silent empty-string fallbacks
 * like `process.env.X ?? ""` for secrets. A sibling project once shipped
 * `cookieSecret: process.env.JWT_SECRET ?? ""`; the empty secret made every
 * session sign/verify fail with a cryptic "Zero-length key is not supported"
 * error and no user could log in. Fail fast with a clear message instead.
 */
import "dotenv/config";
import { parseTrustProxy } from "../lib/trustProxy.js";

function required(name: string, minLength = 1): string {
  const value = process.env[name];
  if (!value || value.length < minLength) {
    throw new Error(
      `[env] Missing or invalid environment variable: ${name}. ` +
        `Copy .env.example to .env and set a real value.` +
        (minLength > 1
          ? ` It must be at least ${minLength} characters long.`
          : "")
    );
  }
  return value;
}

function port(): number {
  const raw = process.env.PORT ?? "3100";
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0 || value > 65535) {
    throw new Error(
      `[env] Invalid PORT: "${raw}". Must be an integer between 1 and 65535.`
    );
  }
  return value;
}

/**
 * Optional secret: blank counts as unset (fail-closed — never hand a blank
 * key to a provider). Unlike required(), a missing value does NOT throw;
 * features that need it degrade honestly (see README.md).
 */
function optionalSecret(name: string): string | null {
  const raw = process.env[name];
  if (!raw || raw.trim() === "") return null;
  return raw.trim();
}

function optionalModel(name: string, fallback = "gemini-3.5-flash"): string {
  const raw = process.env[name];
  if (!raw || raw.trim() === "") return fallback;
  return raw.trim();
}

function optionalEnum<T extends string>(
  name: string,
  allowed: readonly T[],
  fallback: T
): T {
  const raw = process.env[name];
  if (!raw || raw.trim() === "") return fallback;
  const value = raw.trim().toLowerCase();
  if (!(allowed as readonly string[]).includes(value)) {
    throw new Error(
      `[env] Invalid ${name}: "${raw}". ` +
        `Must be one of: ${allowed.join(" | ")}.`
    );
  }
  return value as T;
}

/**
 * Task 05 (M-B8): parse the SECURE_COOKIES env var.
 *
 * - "true" / "false" (case-insensitive, surrounding whitespace ignored)
 *   are the only accepted values; anything else fails startup with a
 *   clear error, so a typo like SECURE_COOKIES=yes cannot silently
 *   leave the session cookie unprotected.
 * - Unset: default true in production, false otherwise — the old
 *   NODE_ENV === "production" behaviour, preserved as the default.
 *
 * Exported pure function (no process access beyond its arguments) so
 * it is unit-testable without booting the server.
 */
export function parseSecureCookies(
  raw: string | undefined,
  nodeEnv: string
): boolean {
  if (raw === undefined || raw.trim() === "") {
    return nodeEnv === "production";
  }
  const value = raw.trim().toLowerCase();
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error(
    `[env] Invalid SECURE_COOKIES: "${raw}". Must be "true" or "false".`
  );
}

function optionalPort(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw || raw.trim() === "") return fallback;
  const value = Number(raw.trim());
  if (!Number.isInteger(value) || value <= 0 || value > 65535) {
    throw new Error(
      `[env] Invalid ${name}: "${raw}". Must be an integer between 1 and 65535.`
    );
  }
  return value;
}

export const ENV = {
  DATABASE_URL: required("DATABASE_URL"),
  JWT_SECRET: required("JWT_SECRET", 32),
  NODE_ENV: process.env.NODE_ENV ?? "development",
  PORT: port(),
  /**
   * Task 08 (M-B6): how many / which proxies Express trusts when reading
   * X-Forwarded-For for req.ip (rate limiters key off req.ip). Default
   * false — local development with no proxy in front. Set explicitly
   * when the app sits behind a trusted reverse proxy / tunnel, e.g.
   * TRUST_PROXY=loopback for a local Cloudflare Tunnel. See
   * server/lib/trustProxy.ts for the valid values. Never set this to
   * "true" unless no client can reach the app except through that proxy.
   */
  TRUST_PROXY: parseTrustProxy(process.env.TRUST_PROXY),
  /**
   * Task 05 (M-B8): whether the session cookie gets the `Secure` flag.
   * Previously this was tied to NODE_ENV === "production", which broke
   * the real deployment shape: the app is served over HTTPS (Cloudflare
   * Tunnel) while NODE_ENV is left at "development", so the cookie went
   * out without Secure. Now SECURE_COOKIES=true sets it explicitly
   * regardless of NODE_ENV; unset, it defaults to true in production
   * and false otherwise. An invalid (non-boolean) value fails startup.
   * Note: setting SECURE_COOKIES=false in production is allowed but
   * NOT recommended — the session cookie then travels without Secure
   * protection; see .env.example. Startup is deliberately NOT failed
   * for that case, so a local production-mode run over plain HTTP
   * (pnpm start without a tunnel) keeps working.
   */
  SECURE_COOKIES: parseSecureCookies(
    process.env.SECURE_COOKIES,
    process.env.NODE_ENV ?? "development"
  ),
  /**
   * Optional Google Gemini API key (AI Studio free tier — see README.md).
   * When unset (or AI_PROVIDER is not "gemini"), the app runs in
   * template/demo mode: the deterministic local engine serves interviews
   * and /api/v1/chat answers 503. Never commit a real key.
   */
  GEMINI_API_KEY: optionalSecret("GEMINI_API_KEY"),
  /** Gemini model id. Defaults to gemini-3.5-flash (busy models fall back automatically). */
  GEMINI_MODEL: optionalModel("GEMINI_MODEL"),
  /**
   * Gemini Live model for the real-time voice interview. Optional:
   * defaults to gemini-3.8-live, falls back to gemini-3.1-flash-live-preview
   * (see server/ai/geminiLive.ts).
   */
  GEMINI_LIVE_MODEL: optionalModel("GEMINI_LIVE_MODEL", "gemini-3.8-live"),
  /**
   * Which AI engine interviews use: "gemini" (explicit opt-in) or
   * "template" (default demo mode). Gemini additionally requires
   * GEMINI_API_KEY and AI_MODE != "force-template".
   */
  AI_PROVIDER: optionalEnum("AI_PROVIDER", ["gemini", "template"], "template"),
  /**
   * "auto" (default) lets a configured Gemini run; "force-template" pins
   * the built-in engine even when a key is set (useful for demos/tests).
   */
  AI_MODE: optionalEnum("AI_MODE", ["auto", "force-template"], "auto"),
  /**
   * Task 05 (H-5): generic SMTP settings for transactional email
   * (password reset, email verification). Provider-agnostic — any SMTP
   * server works (Gmail, Outlook, Mailgun, a local relay, …). ALL are
   * optional: when any of HOST/USER/PASS/FROM is missing, email is
   * treated as unconfigured and the forgot/resend endpoints answer 503
   * ("email not configured") instead of pretending an email was sent.
   * See server/lib/email.ts (isEmailConfigured). Never commit real
   * credentials — they belong in .env only.
   */
  SMTP_HOST: optionalSecret("SMTP_HOST"),
  /** SMTP port. Default 587 (STARTTLS). Use 465 for implicit TLS. */
  SMTP_PORT: optionalPort("SMTP_PORT", 587),
  SMTP_USER: optionalSecret("SMTP_USER"),
  SMTP_PASS: optionalSecret("SMTP_PASS"),
  /** Address shown in the From header, e.g. "MockMate <noreply@example.com>". */
  SMTP_FROM: optionalSecret("SMTP_FROM"),
} as const;

export type Env = typeof ENV;
