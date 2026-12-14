/**
 * Authentication guard for protected routes.
 *
 * Reads the `mockmate_session` httpOnly cookie, verifies the JWT, then
 * loads the current user from the database and checks the token against
 * it (Task 08, H-1):
 *
 * 1. The JWT signature and expiry must verify (verifySession).
 * 2. The user must still exist in the database.
 * 3. The JWT's tokenVersion must equal users.tokenVersion. Bumping the
 *    column (admin role change, admin seeding/promotion) invalidates all
 *    previously issued tokens for that user immediately.
 * 4. The role attached to the request is the CURRENT database role — the
 *    role claim inside the JWT is never trusted. A demoted admin loses
 *    admin access on their very next request, even with a token that
 *    still carries role "admin" and has days left before expiry.
 *
 * Any failure — missing/invalid/expired token, missing user, version
 * mismatch, or a database error while checking — responds 401 JSON
 * (fail-closed; a DB outage must never degrade into trusting the token).
 * Authorization (ownership, roles) is enforced per-route on top.
 */
import type { NextFunction, Request, Response } from "express";
import { eq } from "drizzle-orm";
import { db } from "../../drizzle/db.js";
import { users } from "../../drizzle/schema.js";
import { SESSION_COOKIE, verifySession } from "../lib/auth.js";

declare global {
  namespace Express {
    interface Request {
      user?: { id: number; role: string };
    }
  }
}

/**
 * Checks a session token exactly as described above and returns the
 * current user, or null. Shared by requireAuth (REST) and the live voice
 * WebSocket, whose upgrade request does not pass through Express.
 */
export async function authenticateToken(
  token: unknown
): Promise<{ id: number; role: string } | null> {
  if (typeof token !== "string" || token.length === 0) return null;
  const session = await verifySession(token);
  if (!session) return null;
  let rows;
  try {
    rows = await db
      .select({
        id: users.id,
        role: users.role,
        tokenVersion: users.tokenVersion,
      })
      .from(users)
      .where(eq(users.id, session.userId))
      .limit(1);
  } catch {
    // Fail closed: if the user cannot be checked, the token is not trusted.
    return null;
  }
  const user = rows[0] ?? null;
  if (!user || user.tokenVersion !== session.tokenVersion) return null;
  // Authoritative role comes from the database, never from the JWT claim.
  return { id: user.id, role: user.role };
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const user = await authenticateToken(req.cookies?.[SESSION_COOKIE]);
  if (!user) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  req.user = user;
  next();
}
