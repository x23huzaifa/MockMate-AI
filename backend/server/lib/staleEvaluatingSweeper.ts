/**
 * Stale-`evaluating` sweeper (Task 05, H-8).
 *
 * An answer that crashes mid-evaluation can leave a session stuck in
 * `evaluating` with no automatic recovery (the runner only polls while
 * the page is open, and pause → resume is the only manual escape).
 * This module resets sessions that have sat in `evaluating` longer than
 * STALE_EVALUATING_AFTER_MS back to `awaiting_answer`, so the candidate
 * can re-submit the same question instead of owning a dead session.
 *
 * `awaiting_answer` is the safe target: the answer row was never written
 * (the turn transaction rolls back on failure), so the current question
 * is still unanswered and the state machine accepts
 * `evaluating → awaiting_answer`.
 *
 * Wired in server/_core/index.ts: once at startup, then every 10 min.
 */
import { and, eq, lt } from "drizzle-orm";
import { db } from "../../drizzle/db.js";
import { interviewSessions } from "../../drizzle/schema.js";

/** A session stuck in `evaluating` longer than this is presumed abandoned. */
export const STALE_EVALUATING_AFTER_MS = 10 * 60 * 1000;

/** Cutoff instant: rows with updatedAt older than this are stale. */
export function staleEvaluatingCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - STALE_EVALUATING_AFTER_MS);
}

/** Pure predicate, unit-tested: is this updatedAt stale as of `now`? */
export function isStaleEvaluating(
  updatedAt: Date | string,
  now: Date = new Date()
): boolean {
  const at = updatedAt instanceof Date ? updatedAt : new Date(updatedAt);
  if (Number.isNaN(at.getTime())) return false;
  return at.getTime() < staleEvaluatingCutoff(now).getTime();
}

/**
 * Reset every session stuck in `evaluating` since before the cutoff back
 * to `awaiting_answer`. Returns the number of sessions reset (0 when
 * there is nothing stale — the normal case).
 */
export async function sweepStaleEvaluatingSessions(
  now: Date = new Date()
): Promise<number> {
  const cutoff = staleEvaluatingCutoff(now);
  const result = await db
    .update(interviewSessions)
    .set({ status: "awaiting_answer" })
    .where(
      and(
        eq(interviewSessions.status, "evaluating"),
        lt(interviewSessions.updatedAt, cutoff)
      )
    );
  // mysql2 update result: [ResultSetHeader, ...]; affectedRows is the count.
  const header = Array.isArray(result) ? (result[0] as unknown) : null;
  const affected =
    header !== null &&
    typeof header === "object" &&
    "affectedRows" in header &&
    typeof (header as { affectedRows: unknown }).affectedRows === "number"
      ? (header as { affectedRows: number }).affectedRows
      : 0;
  return affected;
}
