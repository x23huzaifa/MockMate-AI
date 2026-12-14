/**
 * Notifications API (mounted at /api/v1/notifications, all endpoints
 * require auth — Task 05, H-10).
 *
 * - GET /             list my notifications, newest first (?limit, cap 100)
 * - GET /unread-count { unreadCount }
 * - POST /:id/read    mark one of my notifications read (404 for missing
 *                     rows AND for other users' rows — no IDOR leak)
 * - POST /read-all    mark all my unread notifications read
 *
 * Every query is scoped to req.user.id: a user can never list, count, or
 * mark another user's notifications. Rows are created by
 * server/lib/notifications.ts (interview completion, admin role change).
 */
import { Router } from "express";
import type { Request } from "express";
import { and, desc, eq } from "drizzle-orm";
import { db } from "../../drizzle/db.js";
import { notifications } from "../../drizzle/schema.js";
import type { Notification } from "../../drizzle/schema.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";

const router = Router();

function userIdOf(req: Request): number | null {
  return req.user?.id ?? null;
}

function parseIdParam(raw: string | string[]): number | null {
  const s = Array.isArray(raw) ? raw[0] : raw;
  const id = Number(s);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function parseLimit(raw: unknown): number {
  const n = typeof raw === "string" ? Number(raw) : NaN;
  if (!Number.isInteger(n) || n <= 0) return 50;
  return Math.min(n, 100);
}

export function toPublicNotification(row: Notification) {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    isRead: row.isRead,
    createdAt: row.createdAt,
  };
}

// ---------------------------------------------------------------------------
// GET / — my notifications, newest first
// ---------------------------------------------------------------------------

router.get(
  "/",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const rows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, userId))
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(parseLimit(req.query.limit));
    res.status(200).json({ notifications: rows.map(toPublicNotification) });
  })
);

// ---------------------------------------------------------------------------
// GET /unread-count — how many of my notifications are unread
// ---------------------------------------------------------------------------

router.get(
  "/unread-count",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    // Select ids only and count in JS: the per-user unread set is small,
    // and this keeps the query shape trivially testable. (A SQL COUNT
    // would be the optimisation if notification volume ever grew.)
    const rows = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, userId),
          eq(notifications.isRead, false)
        )
      );
    res.status(200).json({ unreadCount: rows.length });
  })
);

// ---------------------------------------------------------------------------
// POST /:id/read — mark one of my notifications read
// ---------------------------------------------------------------------------

router.post(
  "/:id/read",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const id = parseIdParam(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Invalid notification id." });
      return;
    }
    // Ownership is checked by selecting first: the same id belonging to
    // another user must 404, never 403-with-a-leak or a silent success.
    const rows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.id, id))
      .limit(1);
    const row = rows[0] ?? null;
    if (!row || row.userId !== userId) {
      res.status(404).json({ error: "Notification not found." });
      return;
    }
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(eq(notifications.id, id));
    res.status(200).json({ notification: toPublicNotification({ ...row, isRead: true }) });
  })
);

// ---------------------------------------------------------------------------
// POST /read-all — mark all my unread notifications read
// ---------------------------------------------------------------------------

router.post(
  "/read-all",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(
        and(
          eq(notifications.userId, userId),
          eq(notifications.isRead, false)
        )
      );
    res.status(200).json({ ok: true });
  })
);

export default router;
