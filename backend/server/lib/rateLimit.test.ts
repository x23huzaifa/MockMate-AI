/**
 * Unit tests for the in-memory fixed-window rate limiter.
 *
 * Time is injected (no fake timers needed): 5 hits per IP per hour are
 * allowed, the 6th is blocked, hits older than the window don't count,
 * and different IPs have independent quotas.
 *
 * Run: pnpm test
 * Status: WRITTEN, NOT EXECUTED in this environment (no node_modules here).
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  AUTH_IDENTIFIER_RATE_LIMIT_MAX_HITS,
  AUTH_RATE_LIMIT_MAX_HITS,
  AUTH_RATE_LIMIT_WINDOW_MS,
  authIdentifierLimiter,
  authLimiter,
  createRateLimiter,
  INTERVIEW_ANSWER_RATE_LIMIT_MAX_HITS,
  INTERVIEW_CREATE_RATE_LIMIT_MAX_HITS,
  interviewAnswerLimiter,
  interviewCreateLimiter,
  isRateLimited,
  RATE_LIMIT_MAX_HITS,
  RATE_LIMIT_WINDOW_MS,
  recordHit,
  registerLimiter,
  resetRateLimit,
} from "./rateLimit.js";

describe("rate limiter (5/hour per key)", () => {
  beforeEach(() => {
    resetRateLimit();
  });

  it("allows up to 5 hits, blocks the 6th", () => {
    const t = 1_000_000;
    for (let i = 0; i < RATE_LIMIT_MAX_HITS; i++) {
      expect(isRateLimited("1.2.3.4", t + i)).toBe(false);
      recordHit("1.2.3.4", t + i);
    }
    expect(isRateLimited("1.2.3.4", t + RATE_LIMIT_MAX_HITS)).toBe(true);
  });

  it("window resets after one hour", () => {
    const t = 1_000_000;
    for (let i = 0; i < RATE_LIMIT_MAX_HITS; i++) recordHit("1.2.3.4", t);
    expect(isRateLimited("1.2.3.4", t + 1000)).toBe(true);
    // Just past the window edge, old hits no longer count.
    expect(isRateLimited("1.2.3.4", t + RATE_LIMIT_WINDOW_MS + 1)).toBe(false);
  });

  it("quotas are independent per key (IP)", () => {
    const t = 1_000_000;
    for (let i = 0; i < RATE_LIMIT_MAX_HITS; i++) recordHit("1.2.3.4", t);
    expect(isRateLimited("1.2.3.4", t)).toBe(true);
    expect(isRateLimited("5.6.7.8", t)).toBe(false);
  });

  it("hits exactly at the window boundary are expired", () => {
    const t = 1_000_000;
    recordHit("1.2.3.4", t);
    // A hit at exactly now - WINDOW_MS is NOT within the window (t > cutoff).
    expect(isRateLimited("1.2.3.4", t + RATE_LIMIT_WINDOW_MS)).toBe(false);
    expect(isRateLimited("1.2.3.4", t + RATE_LIMIT_WINDOW_MS - 1)).toBe(false);
  });

  it("recordHit returns the key to a clean state after reset", () => {
    recordHit("9.9.9.9");
    resetRateLimit();
    expect(isRateLimited("9.9.9.9")).toBe(false);
  });
});

describe("createRateLimiter factory (auth: 10 / 15 min)", () => {
  it("auth limiter allows 10 hits, blocks the 11th", () => {
    authLimiter.reset();
    const t = 2_000_000;
    for (let i = 0; i < AUTH_RATE_LIMIT_MAX_HITS; i++) {
      expect(authLimiter.isLimited("9.9.9.9", t + i)).toBe(false);
      authLimiter.record("9.9.9.9", t + i);
    }
    expect(authLimiter.isLimited("9.9.9.9", t + AUTH_RATE_LIMIT_MAX_HITS)).toBe(
      true
    );
    authLimiter.reset();
  });

  it("auth window is 15 minutes", () => {
    expect(AUTH_RATE_LIMIT_WINDOW_MS).toBe(15 * 60 * 1000);
  });

  it("retryAfterSeconds returns 0 when not limited, positive when limited", () => {
    const limiter = createRateLimiter(2, 60_000);
    const t = 3_000_000;
    expect(limiter.retryAfterSeconds("k", t)).toBe(0);
    limiter.record("k", t);
    limiter.record("k", t + 1000);
    expect(limiter.isLimited("k", t + 1000)).toBe(true);
    // Oldest hit at t expires at t + 60s → ~59s remaining from t+1000.
    expect(limiter.retryAfterSeconds("k", t + 1000)).toBe(59);
  });

  it("independent limiter instances do not share state", () => {
    const a = createRateLimiter(1, 60_000);
    const b = createRateLimiter(1, 60_000);
    a.record("k");
    expect(a.isLimited("k")).toBe(true);
    expect(b.isLimited("k")).toBe(false);
  });

  it("clear(key) forgets only that key (Task 08, M-B10)", () => {
    const limiter = createRateLimiter(1, 60_000);
    limiter.record("victim@example.com");
    limiter.record("other@example.com");
    expect(limiter.isLimited("victim@example.com")).toBe(true);
    limiter.clear("victim@example.com");
    expect(limiter.isLimited("victim@example.com")).toBe(false);
    expect(limiter.isLimited("other@example.com")).toBe(true);
  });
});

describe("Task 08 limiters (H-2, M-B10)", () => {
  it("interview create: 10/hour per user, quotas independent per user", () => {
    interviewCreateLimiter.reset();
    const t = 4_000_000;
    for (let i = 0; i < INTERVIEW_CREATE_RATE_LIMIT_MAX_HITS; i++) {
      expect(interviewCreateLimiter.isLimited("interviews:create:1", t + i)).toBe(false);
      interviewCreateLimiter.record("interviews:create:1", t + i);
    }
    expect(interviewCreateLimiter.isLimited("interviews:create:1", t + 10)).toBe(true);
    expect(interviewCreateLimiter.isLimited("interviews:create:2", t + 10)).toBe(false);
    interviewCreateLimiter.reset();
  });

  it("interview answer: 60/hour per user", () => {
    interviewAnswerLimiter.reset();
    const t = 5_000_000;
    for (let i = 0; i < INTERVIEW_ANSWER_RATE_LIMIT_MAX_HITS; i++) {
      interviewAnswerLimiter.record("interviews:answer:1", t + i);
    }
    expect(interviewAnswerLimiter.isLimited("interviews:answer:1", t + 60)).toBe(true);
    expect(interviewAnswerLimiter.isLimited("interviews:answer:2", t + 60)).toBe(false);
    interviewAnswerLimiter.reset();
  });

  it("auth identifier bucket: 20/15 min, independent of the IP bucket", () => {
    authIdentifierLimiter.reset();
    authLimiter.reset();
    const t = 6_000_000;
    for (let i = 0; i < AUTH_IDENTIFIER_RATE_LIMIT_MAX_HITS; i++) {
      authIdentifierLimiter.record("login:user@example.com", t + i);
    }
    expect(authIdentifierLimiter.isLimited("login:user@example.com", t + 20)).toBe(true);
    expect(authIdentifierLimiter.isLimited("login:other@example.com", t + 20)).toBe(false);
    // Filling the identifier bucket does not fill the IP bucket.
    expect(authLimiter.isLimited("1.2.3.4", t + 20)).toBe(false);
    authIdentifierLimiter.reset();
    authLimiter.reset();
  });
});

describe("Task 05 (M-B10): register has its own bucket", () => {
  it("register limiter allows 10/15 min per IP, like login", () => {
    registerLimiter.reset();
    const t = 7_000_000;
    for (let i = 0; i < AUTH_RATE_LIMIT_MAX_HITS; i++) {
      expect(registerLimiter.isLimited("9.9.9.9", t + i)).toBe(false);
      registerLimiter.record("9.9.9.9", t + i);
    }
    expect(registerLimiter.isLimited("9.9.9.9", t + AUTH_RATE_LIMIT_MAX_HITS)).toBe(
      true
    );
    expect(registerLimiter.retryAfterSeconds("9.9.9.9", t + 10)).toBeGreaterThan(0);
    registerLimiter.reset();
  });

  it("login and register buckets are independent — one cannot lock out the other", () => {
    authLimiter.reset();
    registerLimiter.reset();
    const t = 8_000_000;
    // Fill the LOGIN bucket for this IP completely.
    for (let i = 0; i < AUTH_RATE_LIMIT_MAX_HITS; i++) {
      authLimiter.record("9.9.9.9", t + i);
    }
    expect(authLimiter.isLimited("9.9.9.9", t + 10)).toBe(true);
    // Registering from the same IP is untouched.
    expect(registerLimiter.isLimited("9.9.9.9", t + 10)).toBe(false);
    // And filling the register bucket leaves login untouched.
    for (let i = 0; i < AUTH_RATE_LIMIT_MAX_HITS; i++) {
      registerLimiter.record("9.9.9.9", t + i);
    }
    expect(registerLimiter.isLimited("9.9.9.9", t + 10)).toBe(true);
    authLimiter.reset();
    registerLimiter.reset();
  });
});
