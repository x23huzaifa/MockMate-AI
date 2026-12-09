/**
 * JWT session tokens (HS256) via jose, signed with ENV.JWT_SECRET.
 *
 * env.ts guarantees JWT_SECRET is at least 32 characters at startup, so the
 * "zero-length key" failure class (empty secret → every sign/verify throws a
 * cryptic DataError) cannot occur here. If the secret is missing, the server
 * refuses to boot with a clear named error instead.
 */
import { SignJWT, jwtVerify } from "jose";
import { eq, sql } from "drizzle-orm";
import { db } from "../../drizzle/db.js";
import { users } from "../../drizzle/schema.js";
import { ENV } from "../_core/env.js";

export const SESSION_COOKIE = "mockmate_session";
const SESSION_TTL = "7d";
const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const secretKey = new TextEncoder().encode(ENV.JWT_SECRET);

export interface SessionPayload {
  userId: number;
  role: string;
  /**
   * Task 08 (H-1): the user's tokenVersion at issue time. requireAuth
   * compares this with users.tokenVersion in the database and rejects
   * mismatches, so bumping the column invalidates old tokens. Optional
   * at the call site (defaults to 0); absent on tokens issued before
   * migration 0010 — verifySession treats a missing claim as 0, matching
   * the column default for existing rows.
   */
  tokenVersion?: number;
}

export async function signSession(payload: SessionPayload): Promise<string> {
  return new SignJWT({
    userId: payload.userId,
    role: payload.role,
    tokenVersion: payload.tokenVersion ?? 0,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(SESSION_TTL)
    .sign(secretKey);
}

/** Returns the session payload, or null for missing/invalid/expired tokens. */
export async function verifySession(
  token: string
): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, secretKey, {
      algorithms: ["HS256"],
    });
    if (
      typeof payload.userId !== "number" ||
      typeof payload.role !== "string"
    ) {
      return null;
    }
    // Tokens issued before migration 0010 carry no tokenVersion claim;
    // treat the missing claim as 0 (the column default for existing rows).
    // A non-numeric claim is a forged/malformed token — reject it.
    const tokenVersion = payload.tokenVersion;
    if (
      tokenVersion !== undefined &&
      (typeof tokenVersion !== "number" || !Number.isInteger(tokenVersion))
    ) {
      return null;
    }
    return {
      userId: payload.userId,
      role: payload.role,
      tokenVersion: tokenVersion ?? 0,
    };
  } catch {
    return null;
  }
}

/** Attributes shared by setting and clearing the session cookie. */
function baseSessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    // Secure cookies require HTTPS; local dev runs on plain HTTP.
    // Task 05 (M-B8): driven by ENV.SECURE_COOKIES, not NODE_ENV —
    // the app is served over HTTPS (Cloudflare Tunnel) while NODE_ENV
    // is still "development", and the old NODE_ENV check left the
    // session cookie without Secure in exactly that deployment.
    secure: ENV.SECURE_COOKIES,
    path: "/",
  };
}

export function sessionCookieOptions() {
  return {
    ...baseSessionCookieOptions(),
    maxAge: SESSION_MAX_AGE_MS,
  };
}

/**
 * Task 08 (M-B7): options for clearing the session cookie. Browsers only
 * clear a cookie when the clearing attributes match the ones it was set
 * with — the old logout used `{ path: "/" }` only, so a production cookie
 * set with httpOnly + sameSite + secure could survive logout. These options
 * mirror sessionCookieOptions() exactly except maxAge (clearCookie sets
 * its own expiry in the past).
 */
export function sessionCookieClearOptions() {
  return baseSessionCookieOptions();
}

/**
 * Task 05 (H-5): bumps a user's session-revocation counter by exactly
 * one and returns the new value. Every JWT carries the tokenVersion it
 * was issued at and requireAuth rejects mismatches, so bumping here
 * invalidates ALL previously issued tokens for the user immediately —
 * used after a password change (and reset) so every other session is
 * logged out. The increment runs in SQL (`tokenVersion + 1`), not
 * read-then-write, so two concurrent bumps cannot collapse into one.
 * The caller re-issues the CURRENT session with the new version when
 * the user should stay signed in on this device.
 */
export async function bumpTokenVersion(userId: number): Promise<number> {
  await db
    .update(users)
    .set({ tokenVersion: sql`${users.tokenVersion} + 1` })
    .where(eq(users.id, userId));
  const rows = await db
    .select({ tokenVersion: users.tokenVersion })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const row = rows[0];
  if (!row) {
    throw new Error(`bumpTokenVersion: user ${userId} not found.`);
  }
  return row.tokenVersion;
}
