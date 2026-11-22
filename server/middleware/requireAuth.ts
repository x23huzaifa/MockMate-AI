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

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const token: unknown = req.cookies?.[SESSION_COOKIE];
  if (typeof token !== "string" || token.length === 0) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const session = await verifySession(token);
  if (!session) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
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
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const user = rows[0] ?? null;
  if (!user) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  if (user.tokenVersion !== session.tokenVersion) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  // Authoritative role comes from the database, never from the JWT claim.
  req.user = { id: user.id, role: user.role };
  next();
}
