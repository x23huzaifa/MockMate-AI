/**
 * Admin guard for /api/v1/admin routes.
 *
 * Runs requireAuth first (401 on missing/invalid session), then requires
 * `req.user.role === "admin"` — anything else gets 403 { error: "Forbidden" }.
 *
 * Task 08 (H-1): requireAuth now loads the CURRENT role from the database
 * and checks the tokenVersion, so a demoted admin loses admin access on
 * their very next request. The stale-JWT tradeoff documented here before
 * (role changes took effect only on next login) no longer applies.
 */
import type { NextFunction, Request, Response } from "express";
import { requireAuth } from "./requireAuth.js";

/** Pure role check — unit-testable without HTTP mocks. */
export function isAdminRole(role: unknown): boolean {
  return role === "admin";
}

export async function requireAdmin(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  await requireAuth(req, res, () => {
    if (!req.user || !isAdminRole(req.user.role)) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    next();
  });
}
