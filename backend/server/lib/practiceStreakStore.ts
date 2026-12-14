/**
 * Practice streak data access — one small query, no logic.
 *
 * A "finished interview" is a row in live_interview_results (written by
 * POST /live-interview/sessions/:id/finish). We only need its createdAt.
 */
import { desc, eq } from "drizzle-orm";
import { db } from "../../drizzle/db.js";
import { liveInterviewResults } from "../../drizzle/schema.js";

/**
 * Enough rows for any realistic streak (one finished interview a day for
 * more than a year), while keeping the query small.
 */
export const STREAK_DATES_LIMIT = 500;

/** Finish times of this user's interviews, newest first. */
export async function listFinishedDates(userId: number): Promise<Date[]> {
  const rows = await db
    .select({ createdAt: liveInterviewResults.createdAt })
    .from(liveInterviewResults)
    .where(eq(liveInterviewResults.userId, userId))
    .orderBy(desc(liveInterviewResults.createdAt))
    .limit(STREAK_DATES_LIMIT);
  return rows.map((r) => r.createdAt);
}
