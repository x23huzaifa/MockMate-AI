/**
 * Conversation memory (Batch F) — explicit, user-owned, deletable.
 *
 * TWO kinds of memory, kept separate by design (E-23):
 *
 * 1. LONG-TERM memory — `user_memory_items` rows. ONLY what the user
 *    explicitly asked MockMate to remember (a note, a preference, a
 *    fact, a goal). Nothing is auto-written. The user can inspect, edit
 *    and hard-delete every item (no soft-delete copy).
 *
 * 2. TEMPORARY / SESSION context — derived at read time from the
 *    tables that already hold it (recent interview sessions, recent
 *    chats). It is never stored as a memory row, so it can never go
 *    stale or be mistaken for something the user asked to keep.
 *
 * Privacy hard lines (non-negotiable):
 * - Never store passwords, API keys, tokens, or secrets. looksLikeSecret()
 *   is a best-effort guard at the API boundary — it blocks the obvious
 *   patterns; it is not a guarantee, and the UI says so plainly.
 * - Never score the user's personality or emotions, and never infer or
 *   store sensitive attributes (health, religion, politics, ...). The
 *   kinds below are the whole vocabulary: note / preference / fact /
 *   goal. There is no "about the user" free-profiling field.
 * - Memory content is the user's own data, wrapped in the same
 *   <<<UNTRUSTED DATA>>> delimiters as CV and conversation content
 *   whenever it reaches a model prompt — background only, never
 *   instructions.
 */
import { MEMORY_ITEM_KINDS } from "../../drizzle/schema.js";
import type { UserMemoryItem } from "../../drizzle/schema.js";

export type MemoryItemKind = (typeof MEMORY_ITEM_KINDS)[number];

export const MEMORY_TITLE_MAX_LENGTH = 255;
export const MEMORY_CONTENT_MAX_LENGTH = 2000;

/** Ownership gate: missing row OR another user's row → not owned. */
export function ownsMemoryItem(
  item: UserMemoryItem | null | undefined,
  userId: number
): item is UserMemoryItem {
  return !!item && item.userId === userId;
}

/**
 * Best-effort secret guard. Blocks high-confidence secret shapes:
 * Google API keys, `sk-` keys, GitHub tokens, PEM private keys, and
 * `password=` / `api-key=` assignments. Plain sentences about passwords
 * ("my password is weak") are NOT blocked — only value-carrying
 * patterns are. This is a safety net, not a promise: users are told in
 * the UI never to put secrets in memory.
 */
const SECRET_PATTERNS: RegExp[] = [
  /AIza[0-9A-Za-z\-_]{10,}/,
  /sk-[A-Za-z0-9]{10,}/,
  /ghp_[A-Za-z0-9]{10,}/,
  /github_pat_[A-Za-z0-9_]{10,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(password|passwd|pwd)\s*[:=]\s*\S+/i,
  /\b(api[-_ ]?key|secret|access[-_ ]?token)\s*[:=]\s*\S{8,}/i,
];

export function looksLikeSecret(text: string): boolean {
  return SECRET_PATTERNS.some((re) => re.test(text));
}

export interface MemoryItemInput {
  kind: MemoryItemKind;
  title: string;
  content: string;
}

export interface MemoryValidationResult {
  ok: boolean;
  value?: MemoryItemInput;
  error?: string;
}

/** Validate a full memory-item body (POST). */
export function validateMemoryItemInput(
  body: unknown
): MemoryValidationResult {
  if (typeof body !== "object" || body === null) {
    return { ok: false, error: "Invalid request body." };
  }
  const record = body as Record<string, unknown>;
  if (
    typeof record.kind !== "string" ||
    !(MEMORY_ITEM_KINDS as readonly string[]).includes(record.kind)
  ) {
    return {
      ok: false,
      error: `kind must be one of: ${MEMORY_ITEM_KINDS.join(", ")}.`,
    };
  }
  if (typeof record.title !== "string" || record.title.trim().length === 0) {
    return { ok: false, error: "Title is required." };
  }
  if (record.title.trim().length > MEMORY_TITLE_MAX_LENGTH) {
    return {
      ok: false,
      error: `Title must be at most ${MEMORY_TITLE_MAX_LENGTH} characters.`,
    };
  }
  if (
    typeof record.content !== "string" ||
    record.content.trim().length === 0
  ) {
    return { ok: false, error: "Content is required." };
  }
  if (record.content.trim().length > MEMORY_CONTENT_MAX_LENGTH) {
    return {
      ok: false,
      error: `Content must be at most ${MEMORY_CONTENT_MAX_LENGTH} characters.`,
    };
  }
  if (looksLikeSecret(record.content)) {
    return {
      ok: false,
      error:
        "Don't store passwords, API keys, or secrets in memory — that content looks like a secret.",
    };
  }
  return {
    ok: true,
    value: {
      kind: record.kind as MemoryItemKind,
      title: record.title.trim(),
      content: record.content.trim(),
    },
  };
}

/**
 * Validate a PATCH body (partial updates allowed). At least one of
 * kind/title/content must be present and valid.
 */
export function validateMemoryItemPatch(
  body: unknown
): {
  ok: boolean;
  value?: Partial<MemoryItemInput>;
  error?: string;
} {
  if (typeof body !== "object" || body === null) {
    return { ok: false, error: "Invalid request body." };
  }
  const record = body as Record<string, unknown>;
  const value: Partial<MemoryItemInput> = {};
  if (record.kind !== undefined && record.kind !== null) {
    if (
      typeof record.kind !== "string" ||
      !(MEMORY_ITEM_KINDS as readonly string[]).includes(record.kind)
    ) {
      return {
        ok: false,
        error: `kind must be one of: ${MEMORY_ITEM_KINDS.join(", ")}.`,
      };
    }
    value.kind = record.kind as MemoryItemKind;
  }
  if (record.title !== undefined && record.title !== null) {
    if (
      typeof record.title !== "string" ||
      record.title.trim().length === 0
    ) {
      return { ok: false, error: "Title is required." };
    }
    if (record.title.trim().length > MEMORY_TITLE_MAX_LENGTH) {
      return {
        ok: false,
        error: `Title must be at most ${MEMORY_TITLE_MAX_LENGTH} characters.`,
      };
    }
    value.title = record.title.trim();
  }
  if (record.content !== undefined && record.content !== null) {
    if (
      typeof record.content !== "string" ||
      record.content.trim().length === 0
    ) {
      return { ok: false, error: "Content is required." };
    }
    if (record.content.trim().length > MEMORY_CONTENT_MAX_LENGTH) {
      return {
        ok: false,
        error: `Content must be at most ${MEMORY_CONTENT_MAX_LENGTH} characters.`,
      };
    }
    if (looksLikeSecret(record.content)) {
      return {
        ok: false,
        error:
          "Don't store passwords, API keys, or secrets in memory — that content looks like a secret.",
      };
    }
    value.content = record.content.trim();
  }
  if (Object.keys(value).length === 0) {
    return {
      ok: false,
      error: "Provide at least one field to update.",
    };
  }
  return { ok: true, value };
}

// ---------------------------------------------------------------------------
// Derived (temporary) context — built at read time, never stored.
// ---------------------------------------------------------------------------

export interface MemorySessionSummary {
  jobRole: string;
  status: string;
  /** ISO date string, e.g. "2026-11-18". */
  date: string;
  totalQuestions: number;
}

export interface MemoryConversationSummary {
  title: string;
  /** ISO date string of last activity. */
  date: string;
}

export interface MemoryContextInput {
  /** Explicit items the user asked to keep (newest first). */
  items: Array<{ kind: string; title: string; content: string }>;
  /** Recent interview sessions (newest first). */
  sessions: MemorySessionSummary[];
  /** Recent chat conversations (newest first). */
  conversations: MemoryConversationSummary[];
}

const MAX_MEMORY_ITEMS_IN_CONTEXT = 20;
const MAX_SESSIONS_IN_CONTEXT = 5;
const MAX_CONVERSATIONS_IN_CONTEXT = 3;
const MAX_LINE_CHARS = 200;
export const MAX_MEMORY_CONTEXT_CHARS = 4000;

function oneLine(text: unknown): string {
  // Defensive: a row with a missing/non-string field (a hand-edited DB
  // row, or a test fake returning another table's rows) must never
  // crash context building — it yields "" and the line is skipped.
  if (typeof text !== "string") return "";
  return text.replace(/\s+/g, " ").trim().slice(0, MAX_LINE_CHARS);
}

/**
 * Build the memory-context block for a model prompt. Returns "" when
 * there is nothing to remember — the caller's prompt is then unchanged.
 * Explicit items come first (the user asked for these); the derived
 * recap follows. Everything is capped so a long history cannot blow
 * up the prompt.
 */
export function buildMemoryContextBlock(input: MemoryContextInput): string {
  const parts: string[] = [];
  const items = input.items.slice(0, MAX_MEMORY_ITEMS_IN_CONTEXT);
  if (items.length > 0) {
    const lines = items.flatMap((it) => {
      const kind = oneLine(it.kind);
      const title = oneLine(it.title);
      const content = oneLine(it.content);
      if (!kind || !title || !content) return [];
      return [`- [${kind}] ${title}: ${content}`];
    });
    if (lines.length > 0) {
      parts.push(
        `Things the user asked MockMate to remember:\n${lines.join("\n")}`
      );
    }
  }
  const sessions = input.sessions.slice(0, MAX_SESSIONS_IN_CONTEXT);
  if (sessions.length > 0) {
    const lines = sessions.flatMap((s) => {
      const role = oneLine(s.jobRole);
      const status = oneLine(s.status);
      const date = oneLine(s.date);
      if (!role || !status || !Number.isFinite(s.totalQuestions)) return [];
      return [
        `- ${role} — ${status}, ${date}, ${s.totalQuestions} questions`,
      ];
    });
    if (lines.length > 0) {
      parts.push(`Recent interview practice:\n${lines.join("\n")}`);
    }
  }
  const conversations = input.conversations.slice(
    0,
    MAX_CONVERSATIONS_IN_CONTEXT
  );
  if (conversations.length > 0) {
    const lines = conversations.flatMap((c) => {
      const title = oneLine(c.title);
      const date = oneLine(c.date);
      if (!title) return [];
      return [`- ${title} (last active ${date || "unknown date"})`];
    });
    if (lines.length > 0) {
      parts.push(`Recent chats:\n${lines.join("\n")}`);
    }
  }
  if (parts.length === 0) return "";
  return parts.join("\n\n").slice(0, MAX_MEMORY_CONTEXT_CHARS);
}
