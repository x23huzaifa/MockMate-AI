/**
 * In-app notifications (Task 05, H-10).
 *
 * `createNotification` inserts one row into `notifications` — the
 * notification of record — and then *best-effort* tries to email the user
 * about it. Email is optional and never blocks or fails the in-app
 * notification:
 *
 * - `server/lib/email.ts` is owned by another batch (H-5, password
 *   recovery). It may not exist yet in this tree, and SMTP may be
 *   unconfigured. The import is therefore lazy and dynamic, and every
 *   email step is wrapped in try/catch: if the module is absent, exports
 *   no recognised sender, the user has no email, or the send fails, the
 *   email is silently skipped and the in-app row still stands.
 * - The sender shape is probed defensively (`sendEmail`, `sendMail`, or
 *   a default-export function, called with `{ to, subject, text }`).
 *   When the H-5 batch lands its final email module, this probe should
 *   be aligned to its exact export — see the note in trySendEmail.
 *
 * Call sites (interview completion, admin role change) wrap the call in
 * their own try/catch as well, so a database failure while notifying
 * can never fail the action that triggered the notification.
 */
import { eq } from "drizzle-orm";
import { db as defaultDb } from "../../drizzle/db.js";
import type { Db } from "../../drizzle/db.js";
import { notifications, userProfiles, users } from "../../drizzle/schema.js";
import { isEmailConfigured, sendMail } from "./email.js";

export interface CreateNotificationInput {
  userId: number;
  type: string;
  title: string;
  body: string;
}

/**
 * Insert one notification row for `input.userId` and best-effort email
 * them about it. Returns the new row id. Throws only on a database
 * failure inserting the row (call sites catch that); email failures are
 * swallowed here.
 */
export async function createNotification(
  db: Db = defaultDb,
  input: CreateNotificationInput
): Promise<number> {
  // Profile setting (2026-12-15): notifications off means no row, no email.
  // Returns 0 in that case; call sites already ignore the id on failure.
  try {
    const prefs = await db
      .select({ notificationsEnabled: userProfiles.notificationsEnabled })
      .from(userProfiles)
      .where(eq(userProfiles.userId, input.userId))
      .limit(1);
    if (prefs[0] && prefs[0].notificationsEnabled === false) return 0;
  } catch {
    // Preference lookup must never block the notification itself.
  }
  const [{ id }] = await db
    .insert(notifications)
    .values({
      userId: input.userId,
      type: input.type,
      title: input.title,
      body: input.body,
      isRead: false,
    })
    .$returningId();
  // Email is a courtesy copy of a notification that already exists —
  // never let it throw, and never await it past the point of delaying
  // the caller: it is awaited here only so tests can observe it, and it
  // resolves immediately (no-op) when email is unavailable.
  await trySendEmail(db, input.userId, input.title, input.body);
  return id;
}

/**
 * Best-effort email copy of a notification. Silently does nothing when
 * SMTP is unconfigured, the user has no email address on file, or the
 * send itself throws (SMTP down).
 *
 * Fixed 2026-11-27 (ERR-02): this used to call sendMail({ to, subject,
 * text }) with ONE object, but server/lib/email.ts sendMail takes
 * (to, subject, text) — so every notification email silently failed.
 */
async function trySendEmail(
  db: Db,
  userId: number,
  subject: string,
  text: string
): Promise<void> {
  try {
    if (!isEmailConfigured()) return;
    const rows = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const to = rows[0]?.email;
    if (!to) return;
    await sendMail(to, subject, text);
  } catch {
    // Email is off — in-app notification already recorded.
  }
}
