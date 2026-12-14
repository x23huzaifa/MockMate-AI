/**
 * Tiny in-memory fixed-window rate limiters.
 *
 * SINGLE-INSTANCE ONLY: hits live in a process-local Map, so limits are
 * per server process (documented in README — fine for this app's scale;
 * a multi-instance deploy would need a shared store). Old timestamps are
 * pruned lazily on each check/record; no timers, no cleanup thread.
 *
 * `createRateLimiter` builds an independent limiter; the contact-form
 * limiter below is the default instance (kept as module-level functions
 * for backward compatibility with existing tests). The login limiter
 * guards login against credential stuffing (10 failed attempts /
 * 15 min / IP, plus a per-email bucket); register has its own separate
 * bucket (`registerLimiter`, same quota) so the two endpoints cannot
 * lock each other out behind a shared NAT/proxy IP.
 *
 * Pure functions over an injectable `now` — unit-testable without timers.
 */

export interface RateLimiter {
  /** True when `key` has used up its quota in the current window. */
  isLimited(key: string, now?: number): boolean;
  /** Record one hit for `key`. */
  record(key: string, now?: number): void;
  /**
   * Seconds until the oldest hit in the current window expires (for the
   * Retry-After response header). 0 when the key is not limited.
   */
  retryAfterSeconds(key: string, now?: number): number;
  /**
   * Task 08 (M-B10): forget all recorded hits for one key (e.g. a
   * successful login clears the failed-attempt bucket for that email, so
   * a user who finally remembers their password is not locked out by
   * their own earlier mistakes). Other keys are untouched.
   */
  clear(key: string): void;
  /** Test-only: clear all recorded hits. */
  reset(): void;
}

export function createRateLimiter(
  maxHits: number,
  windowMs: number
): RateLimiter {
  const hits = new Map<string, number[]>();

  function prune(key: string, now: number): number[] {
    const cutoff = now - windowMs;
    const arr = hits.get(key) ?? [];
    const kept = arr.filter((t) => t > cutoff);
    if (kept.length === 0) {
      hits.delete(key);
    } else {
      hits.set(key, kept);
    }
    return kept;
  }

  return {
    isLimited(key: string, now: number = Date.now()): boolean {
      return prune(key, now).length >= maxHits;
    },
    record(key: string, now: number = Date.now()): void {
      const kept = prune(key, now);
      kept.push(now);
      hits.set(key, kept);
    },
    retryAfterSeconds(key: string, now: number = Date.now()): number {
      const kept = prune(key, now);
      if (kept.length < maxHits) return 0;
      const oldest = Math.min(...kept);
      return Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    },
    clear(key: string): void {
      hits.delete(key);
    },
    reset(): void {
      hits.clear();
    },
  };
}

// ---------------------------------------------------------------------------
// Contact form: 5 submissions per hour per IP (public endpoint).
// ---------------------------------------------------------------------------

export const RATE_LIMIT_MAX_HITS = 5;
export const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour

const contactLimiter = createRateLimiter(
  RATE_LIMIT_MAX_HITS,
  RATE_LIMIT_WINDOW_MS
);

/** True when `key` has already used up its quota in the current window. */
export function isRateLimited(key: string, now?: number): boolean {
  return contactLimiter.isLimited(key, now);
}

/** Record one hit for `key` in the current window. */
export function recordHit(key: string, now?: number): void {
  contactLimiter.record(key, now);
}

/** Seconds until `key`'s oldest hit expires (Retry-After header value). */
export function retryAfterSeconds(key: string, now?: number): number {
  return contactLimiter.retryAfterSeconds(key, now);
}

/** Test-only: clear all recorded hits. */
export function resetRateLimit(): void {
  contactLimiter.reset();
}

// ---------------------------------------------------------------------------
// Login endpoint: 10 failed attempts per 15 minutes per IP, plus a
// per-email-identifier bucket (authIdentifierLimiter below).
// ---------------------------------------------------------------------------

export const AUTH_RATE_LIMIT_MAX_HITS = 10;
export const AUTH_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

export const authLimiter = createRateLimiter(
  AUTH_RATE_LIMIT_MAX_HITS,
  AUTH_RATE_LIMIT_WINDOW_MS
);

// ---------------------------------------------------------------------------
// Task 05 (M-B10): register gets its OWN bucket, separate from login.
// Login and register previously shared `authLimiter`, so 10 registrations
// from one NAT/proxy IP locked out every login behind it for 15 minutes
// (and vice versa). Same quota (10 / 15 min / IP) — only the bucket is
// separate. Register records every valid attempt after validation
// (mass-registration guard); login records only failed logins, after
// validation (see server/routes/auth.ts).
// ---------------------------------------------------------------------------

export const registerLimiter = createRateLimiter(
  AUTH_RATE_LIMIT_MAX_HITS,
  AUTH_RATE_LIMIT_WINDOW_MS
);

// ---------------------------------------------------------------------------
// Task 08 (M-B10): failed-login attempts per normalized email identifier.
// A second bucket alongside the IP bucket above: an attacker rotating IPs
// cannot brute-force one account forever, and the key is the normalized
// (lowercased, trimmed) email so "User@Example.com" and
// "user@example.com" share one bucket and cannot be used to dodge the
// limit by changing capitalization.
//
// TRADE-OFF (documented): this bucket can temporarily lock out one
// identifier if an attacker deliberately fails logins for a victim's
// email. The threshold is deliberately higher than the IP bucket
// (20 vs 10 per 15 min) and a successful login clears the identifier's
// bucket, so the lockout is short-lived and self-healing for the real
// owner. The generic 401/429 responses never reveal whether the email
// exists, so the bucket leaks no account status.
// ---------------------------------------------------------------------------

export const AUTH_IDENTIFIER_RATE_LIMIT_MAX_HITS = 20;
export const AUTH_IDENTIFIER_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

export const authIdentifierLimiter = createRateLimiter(
  AUTH_IDENTIFIER_RATE_LIMIT_MAX_HITS,
  AUTH_IDENTIFIER_RATE_LIMIT_WINDOW_MS
);

// ---------------------------------------------------------------------------
// Task 08 (H-2): interview creation and answer submission, per user.
// Each answer may trigger one Gemini evaluation call, so these are the
// two most expensive endpoints in the app. Limits follow the existing
// aiAssist convention (20/hr/user) but are sized for real interview use:
// a session is ~5–10 questions, so 10 new interviews/hour and 60
// answers/hour let a legitimate user run several full interviews per
// hour while a runaway client cannot burn the free-tier Gemini quota.
// Keyed by user id (authenticated endpoints), not IP.
// ---------------------------------------------------------------------------

export const INTERVIEW_CREATE_RATE_LIMIT_MAX_HITS = 10;
export const INTERVIEW_CREATE_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour

export const interviewCreateLimiter = createRateLimiter(
  INTERVIEW_CREATE_RATE_LIMIT_MAX_HITS,
  INTERVIEW_CREATE_RATE_LIMIT_WINDOW_MS
);

export const INTERVIEW_ANSWER_RATE_LIMIT_MAX_HITS = 60;
export const INTERVIEW_ANSWER_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour

export const interviewAnswerLimiter = createRateLimiter(
  INTERVIEW_ANSWER_RATE_LIMIT_MAX_HITS,
  INTERVIEW_ANSWER_RATE_LIMIT_WINDOW_MS
);

// ---------------------------------------------------------------------------
// AI chat: 30 requests per hour per user (each message = one LLM call).
// Keyed by user id (authenticated endpoint), not IP.
// ---------------------------------------------------------------------------

export const CHAT_RATE_LIMIT_MAX_HITS = 30;
export const CHAT_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour

export const chatLimiter = createRateLimiter(
  CHAT_RATE_LIMIT_MAX_HITS,
  CHAT_RATE_LIMIT_WINDOW_MS
);

// ---------------------------------------------------------------------------
// AI-assist endpoints (CV builder section assist, skill plans): 20 calls per
// hour per user. Each call = one LLM request; keeps the shared free-tier
// quota (Gemini ~1,500 req/day) usable for everyone.
// Keyed by user id (authenticated endpoints), not IP.
// ---------------------------------------------------------------------------

export const AI_ASSIST_RATE_LIMIT_MAX_HITS = 20;
export const AI_ASSIST_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour

export const aiAssistLimiter = createRateLimiter(
  AI_ASSIST_RATE_LIMIT_MAX_HITS,
  AI_ASSIST_RATE_LIMIT_WINDOW_MS
);
