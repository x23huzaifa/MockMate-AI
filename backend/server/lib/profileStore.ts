/**
 * Communication-profile + memory storage (Batch F).
 *
 * DB access for the two Batch F tables. Pure validation/prompt helpers
 * live in server/lib/communicationProfile.ts and server/lib/memory.ts;
 * this module is the thin DB layer (same shape as loadSettings() in
 * server/routes/settings.ts).
 *
 * Decimal note: drizzle reads the `speechRate` decimal(3,2) column back
 * as a string, so toPublicProfile() parses it and toDbProfile*()
 * stringify it — the API and the prompt builders always see a number.
 */
import { desc, eq, inArray } from "drizzle-orm";
import { db } from "../../drizzle/db.js";
import {
  chatConversations,
  interviewSessions,
  jobProfiles,
  userCommunicationProfiles,
  userMemoryItems,
  type NewUserCommunicationProfile,
  type UserCommunicationProfile as UserCommunicationProfileRow,
  type UserMemoryItem,
} from "../../drizzle/schema.js";
import {
  DEFAULT_COMMUNICATION_PROFILE,
  clampSpeechRate,
  type CommunicationProfile,
} from "./communicationProfile.js";
import {
  buildMemoryContextBlock,
  type MemoryContextInput,
} from "./memory.js";

/** Pick a stored enum value, or the default when it is not a valid one
 * (a hand-edited row, or a test fake returning another table's rows,
 * must never leak an invalid value into a prompt). */
function pickEnum<T extends readonly string[]>(
  list: T,
  value: unknown,
  fallback: T[number]
): T[number] {
  return typeof value === "string" &&
    (list as readonly string[]).includes(value)
    ? (value as T[number])
    : fallback;
}

export function toPublicProfile(
  row: UserCommunicationProfileRow
): CommunicationProfile {
  const d = DEFAULT_COMMUNICATION_PROFILE;
  const rate =
    typeof row.speechRate === "string"
      ? parseFloat(row.speechRate)
      : row.speechRate;
  const voiceName =
    typeof row.preferredVoiceName === "string" &&
    row.preferredVoiceName.trim().length > 0
      ? row.preferredVoiceName.trim()
      : null;
  return {
    chatLanguage: pickEnum(
      ["en", "ur", "roman-ur"] as const,
      row.chatLanguage,
      d.chatLanguage
    ),
    languageMix: pickEnum(
      ["single", "mixed"] as const,
      row.languageMix,
      d.languageMix
    ),
    responseLength: pickEnum(
      ["short", "balanced", "detailed"] as const,
      row.responseLength,
      d.responseLength
    ),
    tone: pickEnum(
      ["formal", "friendly", "professional", "encouraging"] as const,
      row.tone,
      d.tone
    ),
    technicalDetail: pickEnum(
      ["simple", "balanced", "detailed"] as const,
      row.technicalDetail,
      d.technicalDetail
    ),
    speechRate: clampSpeechRate(typeof rate === "number" ? rate : NaN),
    preferredVoiceName: voiceName,
  };
}

/** Convert a partial API profile into the DB write shape (decimal as string). */
export function toDbProfilePatch(
  patch: Partial<CommunicationProfile>
): Partial<NewUserCommunicationProfile> {
  const out: Record<string, unknown> = { ...patch };
  if (typeof out.speechRate === "number") {
    out.speechRate = out.speechRate.toFixed(2);
  }
  return out as Partial<NewUserCommunicationProfile>;
}

/** Full insert row for a new profile (defaults + the given updates). */
export function toDbProfileInsert(
  userId: number,
  patch: Partial<CommunicationProfile>
): NewUserCommunicationProfile {
  const merged: CommunicationProfile = {
    ...DEFAULT_COMMUNICATION_PROFILE,
    ...patch,
  };
  return {
    userId,
    chatLanguage: merged.chatLanguage,
    languageMix: merged.languageMix,
    responseLength: merged.responseLength,
    tone: merged.tone,
    technicalDetail: merged.technicalDetail,
    speechRate: merged.speechRate.toFixed(2),
    preferredVoiceName: merged.preferredVoiceName,
  };
}

/** Load my communication profile; defaults when no row exists yet. */
export async function loadCommunicationProfile(
  userId: number
): Promise<CommunicationProfile> {
  const rows = await db
    .select()
    .from(userCommunicationProfiles)
    .where(eq(userCommunicationProfiles.userId, userId))
    .limit(1);
  return rows[0] ? toPublicProfile(rows[0]) : { ...DEFAULT_COMMUNICATION_PROFILE };
}

export function toPublicMemoryItem(row: UserMemoryItem): {
  id: number;
  kind: string;
  title: string;
  content: string;
  createdAt: Date;
  updatedAt: Date;
} {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    content: row.content,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** My explicit memory items, newest first. */
export async function loadMemoryItems(
  userId: number
): Promise<UserMemoryItem[]> {
  return db
    .select()
    .from(userMemoryItems)
    .where(eq(userMemoryItems.userId, userId))
    .orderBy(desc(userMemoryItems.id));
}

export async function findMemoryItem(
  id: number
): Promise<UserMemoryItem | null> {
  const rows = await db
    .select()
    .from(userMemoryItems)
    .where(eq(userMemoryItems.id, id))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Derived memory context for one user: explicit items + a recap of
 * recent interview sessions and recent chats. Built at read time from
 * the tables that already hold the data — never stored. Returns ""
 * when there is nothing to remember, so callers' prompts stay
 * unchanged.
 */
export async function buildUserMemoryContext(
  userId: number
): Promise<string> {
  const items = await loadMemoryItems(userId);

  const sessions = await db
    .select()
    .from(interviewSessions)
    .where(eq(interviewSessions.userId, userId))
    .orderBy(desc(interviewSessions.id))
    .limit(5);
  const profileIds = [
    ...new Set(
      sessions
        .map((s) => s.jobProfileId)
        .filter((id): id is number => id !== null)
    ),
  ];
  const titles = new Map<number, string>();
  if (profileIds.length > 0) {
    const profiles = await db
      .select()
      .from(jobProfiles)
      .where(inArray(jobProfiles.id, profileIds));
    for (const p of profiles) titles.set(p.id, p.title);
  }

  const conversations = await db
    .select()
    .from(chatConversations)
    .where(eq(chatConversations.userId, userId))
    .orderBy(desc(chatConversations.updatedAt))
    .limit(3);

  const input: MemoryContextInput = {
    items: items.map((i) => ({
      kind: i.kind,
      title: i.title,
      content: i.content,
    })),
    sessions: sessions.map((s) => ({
      jobRole:
        s.jobProfileId !== null
          ? (titles.get(s.jobProfileId) ?? "General")
          : "General",
      status: s.status,
      date: toISODate(s.createdAt),
      totalQuestions: s.totalQuestions,
    })),
    conversations: conversations.map((c) => ({
      title: c.title,
      date: toISODate(c.updatedAt),
    })),
  };
  return buildMemoryContextBlock(input);
}

function toISODate(value: Date | string | null): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "string") return value.slice(0, 10);
  return "(unknown date)";
}
