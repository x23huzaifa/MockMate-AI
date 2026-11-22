/**
 * Live interview persistence — thin data access, no logic.
 *
 * A live interview reuses the existing chat tables (no new migration):
 * one chat_conversations row titled "Live interview — <name>" holds the
 * session, and chat_messages holds the turns (assistant = interviewer,
 * user = candidate). The title prefix is what marks a conversation as a
 * live interview, so the career-chat page and this flow never mix turns.
 */
import { asc, eq } from "drizzle-orm";
import { db } from "../../drizzle/db.js";
import {
  chatConversations,
  chatMessages,
  cvs,
  type ChatConversation,
  type Cv,
} from "../../drizzle/schema.js";

export async function findCv(id: number): Promise<Cv | null> {
  const rows = await db.select().from(cvs).where(eq(cvs.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function createSession(userId: number, title: string): Promise<number> {
  const [row] = await db
    .insert(chatConversations)
    .values({ userId, title: title.slice(0, 200) })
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

export async function deleteTurn(id: number): Promise<void> {
  await db.delete(chatMessages).where(eq(chatMessages.id, id));
}
