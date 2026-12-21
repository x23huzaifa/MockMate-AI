/**
 * Live interview persistence — thin data access, no logic.
 *
 * A live interview reuses the existing chat tables (no new migration):
 * one chat_conversations row titled "Live interview — <name>" holds the
 * session, and chat_messages holds the turns (assistant = interviewer,
 * user = candidate). The title prefix is what marks a conversation as a
 * live interview, so the career-chat page and this flow never mix turns.
 */
import { and, asc, desc, eq } from "drizzle-orm";
import { db } from "../../drizzle/db.js";
import {
  chatConversations,
  chatMessages,
  cvs,
  liveInterviewResults,
  userProfiles,
  type ChatConversation,
  type Cv,
  type LiveInterviewResult,
  type LiveInterviewResultJson,
} from "../../drizzle/schema.js";

import { candidateGoalLine } from "./profileCompletion.js";

/** Sara's goal line from the user's saved My Profile fields ("" if none). */
export async function loadCandidateGoal(userId: number): Promise<string> {
  const rows = await db
    .select()
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId))
    .limit(1);
  const p = rows[0];
  if (!p) return "";
  return candidateGoalLine({
    ...p,
    skills: Array.isArray(p.skills) ? p.skills : [],
  });
}

export async function findCv(id: number): Promise<Cv | null> {
  const rows = await db.select().from(cvs).where(eq(cvs.id, id)).limit(1);
  return rows[0] ?? null;
}

export interface SessionExtras {
  jobDescription?: string | null;
  practiceFocus?: string | null;
  // Coaching / Real Interview setup form (migration 0024).
  sessionMode?: string | null;
  targetJob?: string | null;
  positionLevel?: string | null;
  sessionLanguage?: string | null;
  sessionSkills?: string[] | null;
  currentJobTitle?: string | null;
  company?: string | null;
  cvId?: number | null;
}

export async function createSession(
  userId: number,
  title: string,
  inputMode: "voice" | "text" | "both" | null = null,
  extras: SessionExtras = {}
): Promise<number> {
  const [row] = await db
    .insert(chatConversations)
    .values({
      userId,
      title: title.slice(0, 200),
      inputMode,
      jobDescription: extras.jobDescription ?? null,
      practiceFocus: extras.practiceFocus ?? null,
      sessionMode: extras.sessionMode ?? null,
      targetJob: extras.targetJob ?? null,
      positionLevel: extras.positionLevel ?? null,
      sessionLanguage: extras.sessionLanguage ?? null,
      sessionSkills: extras.sessionSkills ?? null,
      currentJobTitle: extras.currentJobTitle ?? null,
      company: extras.company ?? null,
      cvId: extras.cvId ?? null,
    })
    .$returningId();
  return row.id;
}


export async function findSession(id: number): Promise<ChatConversation | null> {
  const rows = await db
    .select()
    .from(chatConversations)
    .where(eq(chatConversations.id, id))
    .limit(1);
  return rows[0] ?? null;
}

export async function listTurns(
  sessionId: number
): Promise<Array<{ id: number; role: string; content: string }>> {
  const rows = await db
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.conversationId, sessionId))
    .orderBy(asc(chatMessages.id));
  return rows.map((r) => ({ id: r.id, role: r.role, content: r.content }));
}

export async function insertTurn(
  sessionId: number,
  role: "user" | "assistant",
  content: string
): Promise<number> {
  const [row] = await db
    .insert(chatMessages)
    .values({ conversationId: sessionId, role, content })
    .$returningId();
  return row.id;
}

/**
 * Remove a session that never got a single turn (fix 2026-11-29: an
 * opening turn that failed left an empty "Live interview" row behind).
 * Only deletes when it really has no turns. Returns true when deleted.
 */
export async function deleteEmptySession(id: number): Promise<boolean> {
  const turns = await db
    .select({ id: chatMessages.id })
    .from(chatMessages)
    .where(eq(chatMessages.conversationId, id))
    .limit(1);
  if (turns.length > 0) return false;
  await db.delete(chatConversations).where(eq(chatConversations.id, id));
  return true;
}

export async function deleteTurn(id: number): Promise<void> {
  await db.delete(chatMessages).where(eq(chatMessages.id, id));
}

/**
 * Save (or re-save) the end-screen result of one live interview.
 * conversationId is UNIQUE, so a second /finish updates the same row —
 * never a duplicate. Returns the result row id.
 */
export async function saveResult(input: {
  userId: number;
  conversationId: number;
  cvId: number | null;
  result: LiveInterviewResultJson;
}): Promise<number> {
  const targetRole = input.result.targetRole.slice(0, 255);
  await db
    .insert(liveInterviewResults)
    .values({
      userId: input.userId,
      conversationId: input.conversationId,
      cvId: input.cvId,
      targetRole,
      provider: input.result.provider,
      result: input.result,
    })
    .onDuplicateKeyUpdate({
      set: {
        cvId: input.cvId,
        targetRole,
        provider: input.result.provider,
        result: input.result,
      },
    });
  const rows = await db
    .select({ id: liveInterviewResults.id })
    .from(liveInterviewResults)
    .where(eq(liveInterviewResults.conversationId, input.conversationId))
    .limit(1);
  return rows[0]?.id ?? 0;
}

/** Newest first, only this user's rows. */
export async function listResults(userId: number, limit: number): Promise<LiveInterviewResult[]> {
  return db
    .select()
    .from(liveInterviewResults)
    .where(eq(liveInterviewResults.userId, userId))
    .orderBy(desc(liveInterviewResults.createdAt), desc(liveInterviewResults.id))
    .limit(limit);
}

/** One row, only if it belongs to this user (null otherwise). */
export async function findResult(id: number, userId: number): Promise<LiveInterviewResult | null> {
  const rows = await db
    .select()
    .from(liveInterviewResults)
    .where(and(eq(liveInterviewResults.id, id), eq(liveInterviewResults.userId, userId)))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * True once /finish has saved a result for this session (fix 2026-11-29):
 * a finished interview takes no more answers.
 */
export async function isSessionFinished(conversationId: number): Promise<boolean> {
  const rows = await db
    .select({ id: liveInterviewResults.id })
    .from(liveInterviewResults)
    .where(eq(liveInterviewResults.conversationId, conversationId))
    .limit(1);
  return rows.length > 0;
}
