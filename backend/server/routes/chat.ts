/**
 * AI career chat API (mounted at /api/v1/chat, all endpoints require auth).
 *
 * - GET  /status                    → { configured, provider, model } (UI banner)
 * - POST /conversations             → create a conversation
 * - GET  /conversations             → list mine (?limit=, ?offset=, newest first)
 * - GET  /conversations/:id         → conversation + its messages
 * - POST /conversations/:id/messages → { content, language?, cvId?,
 *                                      idempotencyKey? } → saves the user
 *                                      message, calls Gemini, saves +
 *                                      returns the reply. An AI failure
 *                                      rolls the user message back (no
 *                                      orphan); a repeated idempotency key
 *                                      replays the stored reply.
 * - POST /conversations/:id/regenerate → regenerates the last assistant
 *                                      reply (deletes it, asks Gemini
 *                                      again over the earlier history)
 * - DELETE /conversations/:id      → delete conversation + messages
 *
 * Every :id endpoint returns 404 "Conversation not found." for both missing
 * rows and other users' rows (no IDOR leak) via ownsConversation().
 *
 * HONESTY: unlike interviews, chat has NO template fallback — a canned
 * "AI" would be dishonest. Unconfigured → 503 with setup guidance;
 * quota-exhausted → 429 with a friendly retry message.
 *
 * Rate limit: 30 messages/hour per user (each message = one LLM call),
 * keyed by user id. See server/lib/rateLimit.ts.
 */
import { Router } from "express";
import type { Request, Response } from "express";
import { asc, desc, eq } from "drizzle-orm";
import { db } from "../../drizzle/db.js";
import {
  chatConversations,
  chatMessages,
  cvs,
  type ChatConversation,
  type ChatMessage,
  type Cv,
} from "../../drizzle/schema.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { chatLimiter } from "../lib/rateLimit.js";
import { ownsCv } from "../lib/cvFiles.js";
import type { CommunicationProfile } from "../lib/communicationProfile.js";
import {
  buildUserMemoryContext,
  loadCommunicationProfile,
} from "../lib/profileStore.js";
import { aiStatus, buildCvSkillsMatrix } from "../ai/index.js";
import { chatReply, isChatConfigured } from "../ai/chatProvider.js";
import {
  AIConfigError,
  AIQuotaExceededError,
  AIResponseError,
} from "../ai/errors.js";

const router = Router();

export const CHAT_MESSAGE_MAX_LENGTH = 4000;
export const CHAT_TITLE_MAX_LENGTH = 200;
export const CHAT_LIST_DEFAULT_LIMIT = 20;
export const CHAT_LIST_MAX_LIMIT = 100;
export const CHAT_CONTEXT_MESSAGES = 20;
/** Task 05 (H-6): client Idempotency-Key cap (a UUID is 36 chars). */
export const IDEMPOTENCY_KEY_MAX_LENGTH = 128;

// ---------------------------------------------------------------------------
// Pure helpers (exported for unit tests)
// ---------------------------------------------------------------------------

function userIdOf(req: Request): number | null {
  return req.user?.id ?? null;
}

function parseIdParam(raw: string | string[]): number | null {
  const s = Array.isArray(raw) ? raw[0] : raw;
  const id = Number(s);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** Ownership gate: missing row OR another user's row → not owned. */
export function ownsConversation(
  conv: ChatConversation | null | undefined,
  userId: number
): conv is ChatConversation {
  return !!conv && conv.userId === userId;
}

export interface ValidationResult<T> {
  ok: boolean;
  value?: T;
  error?: string;
}

export function validateConversationInput(
  body: unknown
): ValidationResult<{ title: string }> {
  if (typeof body !== "object" || body === null) {
    return { ok: false, error: "Invalid input." };
  }
  const raw = (body as { title?: unknown }).title;
  if (raw === undefined) return { ok: true, value: { title: "New chat" } };
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return { ok: false, error: "Title must be a non-empty string." };
  }
  if (raw.trim().length > CHAT_TITLE_MAX_LENGTH) {
    return {
      ok: false,
      error: `Title must be at most ${CHAT_TITLE_MAX_LENGTH} characters.`,
    };
  }
  return { ok: true, value: { title: raw.trim() } };
}

export function validateMessageInput(
  body: unknown
): ValidationResult<{
  content: string;
  language?: string;
  cvId?: number | null;
  idempotencyKey?: string | null;
}> {
  if (typeof body !== "object" || body === null) {
    return { ok: false, error: "Invalid input." };
  }
  const b = body as {
    content?: unknown;
    language?: unknown;
    cvId?: unknown;
    idempotencyKey?: unknown;
  };
  if (typeof b.content !== "string" || b.content.trim().length === 0) {
    return { ok: false, error: "Message content is required." };
  }
  if (b.content.length > CHAT_MESSAGE_MAX_LENGTH) {
    return {
      ok: false,
      error: `Message must be at most ${CHAT_MESSAGE_MAX_LENGTH} characters.`,
    };
  }
  if (
    b.language !== undefined &&
    !["en", "ur", "roman-ur"].includes(String(b.language))
  ) {
    return { ok: false, error: "Invalid language. Use en, ur, or roman-ur." };
  }
  // Task 05 (H-4): optional CV to attach for tailored advice. Must be a
  // positive integer id when present; ownership is checked in the route
  // (404 for another user's CV, same as the /cvs endpoints).
  let cvId: number | null = null;
  if (b.cvId !== undefined && b.cvId !== null) {
    if (
      typeof b.cvId !== "number" ||
      !Number.isInteger(b.cvId) ||
      b.cvId <= 0
    ) {
      return { ok: false, error: "cvId must be a positive integer." };
    }
    cvId = b.cvId;
  }
  // Task 05 (H-6): optional idempotency key (client sends one UUID per
  // send). A repeat returns the stored reply instead of a duplicate.
  let idempotencyKey: string | null = null;
  if (b.idempotencyKey !== undefined && b.idempotencyKey !== null) {
    if (
      typeof b.idempotencyKey !== "string" ||
      b.idempotencyKey.trim().length === 0 ||
      b.idempotencyKey.length > IDEMPOTENCY_KEY_MAX_LENGTH
    ) {
      return {
        ok: false,
        error: `Idempotency key must be a non-empty string of at most ${IDEMPOTENCY_KEY_MAX_LENGTH} characters.`,
      };
    }
    idempotencyKey = b.idempotencyKey.trim();
  }
  return {
    ok: true,
    value: {
      content: b.content.trim(),
      language:
        b.language === undefined ? undefined : String(b.language),
      cvId,
      idempotencyKey,
    },
  };
}

/** 503 payload when no AI provider is configured — honest, actionable. */
export function unconfiguredBody(): { error: string; hint: string } {
  return {
    error: "AI chat is not configured.",
    hint: "Set AI_PROVIDER=gemini and GEMINI_API_KEY in .env — see README.md in the project repo.",
  };
}

export function toPublicConversation(row: ChatConversation) {
  return {
    id: row.id,
    title: row.title,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function toPublicMessage(row: {
  id: number;
  role: string;
  content: string;
  createdAt: Date;
}) {
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    createdAt: row.createdAt,
  };
}

function autoTitle(content: string): string {
  const t = content.replace(/\s+/g, " ").trim();
  return t.length <= 60 ? t : `${t.slice(0, 57)}…`;
}

/** Task 05 (H-6): the conventional Idempotency-Key header, when the
 * client sends the key as a header instead of in the JSON body. */
export function idempotencyKeyFromHeader(req: Request): string | null {
  const raw = req.headers?.["idempotency-key"];
  const key = Array.isArray(raw) ? raw[0] : raw;
  return typeof key === "string" &&
    key.trim().length > 0 &&
    key.length <= IDEMPOTENCY_KEY_MAX_LENGTH
    ? key.trim()
    : null;
}

// ---------------------------------------------------------------------------
// Internal data access
// ---------------------------------------------------------------------------

async function findConversation(
  id: number
): Promise<ChatConversation | null> {
  const rows = await db
    .select()
    .from(chatConversations)
    .where(eq(chatConversations.id, id))
    .limit(1);
  return rows[0] ?? null;
}

async function findCv(id: number): Promise<Cv | null> {
  const rows = await db
    .select()
    .from(cvs)
    .where(eq(cvs.id, id))
    .limit(1);
  return rows[0] ?? null;
}

async function findMessageById(id: number): Promise<ChatMessage | null> {
  const rows = await db
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.id, id))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Task 05 (H-6): find the stored assistant reply for an idempotency key.
 * The key lives on the assistant row only (see schema comment), so a
 * repeat send replays this row instead of calling Gemini again. The JS
 * filter is a belt-and-braces guard for the in-memory test double, whose
 * where() is a no-op — against real MySQL the where() clause already
 * narrows to the key.
 */
async function findAssistantByIdempotencyKey(
  conversationId: number,
  key: string
): Promise<ChatMessage | null> {
  const rows = await db
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.idempotencyKey, key))
    .limit(1);
  return (
    rows.find(
      (m) =>
        m.conversationId === conversationId &&
        m.role === "assistant" &&
        m.idempotencyKey === key
    ) ?? null
  );
}

/**
 * Task 05 (H-6): roll back one chat message by id. The Gemini call cannot
 * run inside a DB transaction (it takes up to 45 s and would hold a pooled
 * connection), so the user message is inserted first and deleted here when
 * the AI call fails — an AI failure must never leave an orphan user
 * message with no reply.
 */
async function deleteChatMessage(id: number): Promise<void> {
  await db.delete(chatMessages).where(eq(chatMessages.id, id));
}

type ReplyOutcome =
  | { reply: string }
  | { failure: { status: number; body: Record<string, string> } };

/**
 * One Gemini reply with Task 10's single retry on an unusable reply.
 * Quota/config errors are NOT retried. A timeout and an empty reply are
 * different failures, so the caller gets a different honest message for
 * each; the real cause is logged server-side (error name/message only —
 * never prompt or message content). Unexpected (non-AI) errors are
 * rethrown so asyncHandler maps them to a generic 500.
 */
async function generateReply(
  history: Array<{ role: "user" | "assistant"; content: string }>,
  opts: {
    language?: string;
    cvContext?: string;
    communicationProfile?: CommunicationProfile;
    memoryContext?: string;
  }
): Promise<ReplyOutcome> {
  let reply: string | null = null;
  let lastResponseError: AIResponseError | null = null;
  for (let attempt = 0; attempt < 2 && reply === null; attempt++) {
    try {
      reply = await chatReply(history, {
        language: opts.language,
        cvContext: opts.cvContext,
        communicationProfile: opts.communicationProfile,
        memoryContext: opts.memoryContext,
      });
    } catch (err) {
      if (err instanceof AIQuotaExceededError) {
        return {
          failure: {
            status: 429,
            body: { error: "AI is busy, try again in a moment." },
          },
        };
      }
      if (err instanceof AIConfigError) {
        return { failure: { status: 503, body: unconfiguredBody() } };
      }
      if (err instanceof AIResponseError) {
        lastResponseError = err;
        console.error(
          `[chat] Gemini reply failed (attempt ${attempt + 1}/2):`,
          err.name,
          err.message
        );
        continue;
      }
      throw err;
    }
  }
  if (reply !== null) return { reply };
  const timedOut = (lastResponseError?.message ?? "")
    .toLowerCase()
    .includes("timed out");
  return {
    failure: {
      status: 502,
      body: {
        error: timedOut
          ? "Gemini is taking too long right now. Please try again."
          : "The AI gave an unusable reply. Please try again.",
      },
    },
  };
}

/** 404 for missing OR another user's conversation; null when unauthorized. */
async function loadOwnedConversation(
  req: Request,
  res: Response
): Promise<ChatConversation | null> {
  const userId = userIdOf(req);
  const id = parseIdParam(req.params.id);
  if (userId === null) {
    res.status(401).json({ error: "Unauthorized" });
    return null;
  }
  if (id === null) {
    res.status(404).json({ error: "Conversation not found." });
    return null;
  }
  const conv = await findConversation(id);
  if (!ownsConversation(conv, userId)) {
    res.status(404).json({ error: "Conversation not found." });
    return null;
  }
  return conv;
}

// ---------------------------------------------------------------------------
// GET /status — provider status for the UI banner (auth required)
// ---------------------------------------------------------------------------

router.get(
  "/status",
  requireAuth,
  asyncHandler(async (_req, res) => {
    res.status(200).json(aiStatus());
  })
);

// ---------------------------------------------------------------------------
// POST /conversations — create
// ---------------------------------------------------------------------------

router.post(
  "/conversations",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const checked = validateConversationInput(req.body);
    if (!checked.ok || !checked.value) {
      res.status(400).json({ error: checked.error ?? "Invalid input." });
      return;
    }
    await db
      .insert(chatConversations)
      .values({ userId, title: checked.value.title });
    const created = (
      await db
        .select()
        .from(chatConversations)
        .where(eq(chatConversations.userId, userId))
        .orderBy(desc(chatConversations.id))
        .limit(1)
    )[0];
    if (!created) {
      res.status(500).json({ error: "Internal server error." });
      return;
    }
    res.status(201).json({ conversation: toPublicConversation(created) });
  })
);

// ---------------------------------------------------------------------------
// GET /conversations — list mine, newest first, paginated
// ---------------------------------------------------------------------------

router.get(
  "/conversations",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const rawLimit = Number(req.query.limit ?? CHAT_LIST_DEFAULT_LIMIT);
    const rawOffset = Number(req.query.offset ?? 0);
    const limit = Number.isInteger(rawLimit)
      ? Math.min(CHAT_LIST_MAX_LIMIT, Math.max(1, rawLimit))
      : CHAT_LIST_DEFAULT_LIMIT;
    const offset =
      Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;
    const rows = await db
      .select()
      .from(chatConversations)
      .where(eq(chatConversations.userId, userId))
      .orderBy(desc(chatConversations.updatedAt))
      .limit(limit)
      .offset(offset);
    res.status(200).json({
      conversations: rows.map(toPublicConversation),
      limit,
      offset,
    });
  })
);

// ---------------------------------------------------------------------------
// GET /conversations/:id — detail + messages
// ---------------------------------------------------------------------------

router.get(
  "/conversations/:id",
  requireAuth,
  asyncHandler(async (req, res) => {
    const conv = await loadOwnedConversation(req, res);
    if (!conv) return;
    const messages = await db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.conversationId, conv.id))
      .orderBy(asc(chatMessages.id));
    res.status(200).json({
      conversation: toPublicConversation(conv),
      messages: messages.map(toPublicMessage),
    });
  })
);

// ---------------------------------------------------------------------------
// POST /conversations/:id/messages — chat turn
// ---------------------------------------------------------------------------

router.post(
  "/conversations/:id/messages",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const conv = await loadOwnedConversation(req, res);
    if (!conv) return;

    const rateKey = `chat:${userId}`;
    if (chatLimiter.isLimited(rateKey)) {
      res.set("Retry-After", String(chatLimiter.retryAfterSeconds(rateKey)));
      res.status(429).json({
        error:
          "Too many chat messages. Please wait a while before sending another.",
      });
      return;
    }

    const checked = validateMessageInput(req.body);
    if (!checked.ok || !checked.value) {
      res.status(400).json({ error: checked.error ?? "Invalid input." });
      return;
    }

    // Task 05 (H-4): optional CV context. The CV is loaded ownership-
    // checked (404 for another user's CV, same as the /cvs endpoints)
    // and condensed with the same buildCvSkillsMatrix used by evaluation
    // — never a raw CV dump. chatReply wraps it in untrustedBlock
    // delimiters: labelled untrusted data, never instructions.
    let cvContext = "";
    if (checked.value.cvId != null) {
      const cv = await findCv(checked.value.cvId);
      if (!ownsCv(cv, userId)) {
        res.status(404).json({ error: "CV not found." });
        return;
      }
      cvContext = buildCvSkillsMatrix(
        cv.userCorrectedJson ?? cv.parsedJson
      );
    }

    // Task 05 (H-6): idempotent replay. A repeated key returns the
    // already-stored assistant reply — no new rows, no new LLM call, no
    // rate-limit charge. Checked before the configured/limiter gates so
    // a replay works even if Gemini is temporarily unconfigured. The key
    // may arrive in the JSON body (what the client sends) or as an
    // Idempotency-Key header (the conventional name); the body wins.
    const idempotencyKey =
      checked.value.idempotencyKey ?? idempotencyKeyFromHeader(req);
    if (idempotencyKey) {
      const existing = await findAssistantByIdempotencyKey(
        conv.id,
        idempotencyKey
      );
      if (existing) {
        res.status(201).json({
          assistantMessage: toPublicMessage(existing),
          replayed: true,
        });
        return;
      }
    }

    if (!isChatConfigured()) {
      res.status(503).json(unconfiguredBody());
      return;
    }

    chatLimiter.record(rateKey);

    // Task 05 (H-6): insert the user message first and keep its id.
    // The Gemini call cannot run inside a DB transaction (up to 45 s),
    // so on any AI failure the user message is deleted again below —
    // an AI failure must never leave an orphan user message with no
    // reply. $returningId() avoids the newest-row re-select race.
    const [userRow] = await db
      .insert(chatMessages)
      .values({
        conversationId: conv.id,
        role: "user",
        content: checked.value.content,
      })
      .$returningId();
    const userMessageId = userRow?.id;
    if (!userMessageId) {
      res.status(500).json({ error: "Internal server error." });
      return;
    }

    // Recent history for context (bounded — never the whole table).
    const history = await db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.conversationId, conv.id))
      .orderBy(desc(chatMessages.id))
      .limit(CHAT_CONTEXT_MESSAGES);
    history.reverse();

    let outcome: ReplyOutcome;
    try {
      // Batch F: the user's communication profile + memory context shape
      // the reply (tone, length, depth, mixing; remembered items and
      // recent practice as background). The per-message language wins
      // when the client sent one; otherwise the profile's chat language
      // is the default — the client picker starts from the same value.
      const profile = await loadCommunicationProfile(userId);
      const memoryContext = await buildUserMemoryContext(userId);
      outcome = await generateReply(
        history.map((m) => ({
          role: m.role as "user" | "assistant",
          content: m.content,
        })),
        {
          language: checked.value.language ?? profile.chatLanguage,
          cvContext: cvContext || undefined,
          communicationProfile: profile,
          memoryContext: memoryContext || undefined,
        }
      );
    } catch (err) {
      // Unexpected (non-AI) error: roll the user message back, then let
      // asyncHandler map it to a generic 500.
      await deleteChatMessage(userMessageId);
      throw err;
    }
    if ("failure" in outcome) {
      await deleteChatMessage(userMessageId);
      res.status(outcome.failure.status).json(outcome.failure.body);
      return;
    }
    const reply = outcome.reply;

    // Store the reply with the idempotency key so a retried send replays
    // it. A concurrent retry with the same key may win the race — the
    // unique index raises ER_DUP_ENTRY, in which case return its row.
    let assistantMessage: ChatMessage | null = null;
    try {
      const [assistantRow] = await db
        .insert(chatMessages)
        .values({
          conversationId: conv.id,
          role: "assistant",
          content: reply,
          idempotencyKey,
        })
        .$returningId();
      assistantMessage = assistantRow?.id
        ? await findMessageById(assistantRow.id)
        : null;
    } catch (err) {
      if (
        (err as { code?: string })?.code === "ER_DUP_ENTRY" &&
        idempotencyKey
      ) {
        const existing = await findAssistantByIdempotencyKey(
          conv.id,
          idempotencyKey
        );
        if (existing) {
          res.status(201).json({
            assistantMessage: toPublicMessage(existing),
            replayed: true,
          });
          return;
        }
      }
      await deleteChatMessage(userMessageId);
      throw err;
    }

    // Auto-title untitled conversations from the first user message.
    if (conv.title === "New chat") {
      await db
        .update(chatConversations)
        .set({ title: autoTitle(checked.value.content) })
        .where(eq(chatConversations.id, conv.id));
    } else {
      await db
        .update(chatConversations)
        .set({ updatedAt: new Date() })
        .where(eq(chatConversations.id, conv.id));
    }

    res.status(201).json({
      assistantMessage: assistantMessage
        ? toPublicMessage(assistantMessage)
        : null,
    });
  })
);

// ---------------------------------------------------------------------------
// POST /conversations/:id/regenerate — regenerate the last assistant reply
//
// Task 05 (M-B19): the client Regenerate button calls this. The last
// assistant message is replaced: Gemini is asked again over the history
// WITHOUT that reply, and only on success is the old reply deleted and
// the new one stored — an AI failure leaves the old reply untouched.
// No idempotency key: a regenerate is by definition a new generation.
// The CV picker does not apply here (no cvId is stored per message);
// regenerate reuses the visible history only.
// ---------------------------------------------------------------------------

router.post(
  "/conversations/:id/regenerate",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const conv = await loadOwnedConversation(req, res);
    if (!conv) return;

    const rateKey = `chat:${userId}`;
    if (chatLimiter.isLimited(rateKey)) {
      res.set("Retry-After", String(chatLimiter.retryAfterSeconds(rateKey)));
      res.status(429).json({
        error:
          "Too many chat messages. Please wait a while before sending another.",
      });
      return;
    }

    const recent = await db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.conversationId, conv.id))
      .orderBy(desc(chatMessages.id))
      .limit(CHAT_CONTEXT_MESSAGES + 1);
    const lastAssistant =
      recent.find(
        (m) => m.conversationId === conv.id && m.role === "assistant"
      ) ?? null;
    if (!lastAssistant) {
      res
        .status(404)
        .json({ error: "No assistant reply to regenerate." });
      return;
    }

    if (!isChatConfigured()) {
      res.status(503).json(unconfiguredBody());
      return;
    }

    chatLimiter.record(rateKey);

    // History WITHOUT the reply being replaced, chronological, bounded.
    const history = recent
      .filter(
        (m) => m.conversationId === conv.id && m.id !== lastAssistant.id
      )
      .reverse();

    // Batch F: regenerate uses the same profile + memory as a fresh
    // send — previously it dropped both (and defaulted to English).
    // The CV picker still does not apply (no cvId is stored per message).
    const profile = await loadCommunicationProfile(userId);
    const memoryContext = await buildUserMemoryContext(userId);
    const outcome = await generateReply(
      history.map((m) => ({
        role: m.role as "user" | "assistant",
        content: m.content,
      })),
      {
        language: profile.chatLanguage,
        communicationProfile: profile,
        memoryContext: memoryContext || undefined,
      }
    );
    if ("failure" in outcome) {
      res.status(outcome.failure.status).json(outcome.failure.body);
      return;
    }

    await deleteChatMessage(lastAssistant.id);
    const [assistantRow] = await db
      .insert(chatMessages)
      .values({
        conversationId: conv.id,
        role: "assistant",
        content: outcome.reply,
        idempotencyKey: null,
      })
      .$returningId();
    const assistantMessage = assistantRow?.id
      ? await findMessageById(assistantRow.id)
      : null;
    await db
      .update(chatConversations)
      .set({ updatedAt: new Date() })
      .where(eq(chatConversations.id, conv.id));

    res.status(201).json({
      assistantMessage: assistantMessage
        ? toPublicMessage(assistantMessage)
        : null,
    });
  })
);

// ---------------------------------------------------------------------------
// DELETE /conversations/:id
// ---------------------------------------------------------------------------

router.delete(
  "/conversations/:id",
  requireAuth,
  asyncHandler(async (req, res) => {
    const conv = await loadOwnedConversation(req, res);
    if (!conv) return;
    await db
      .delete(chatConversations)
      .where(eq(chatConversations.id, conv.id));
    res.status(200).json({ ok: true });
  })
);

export default router;
