/**
 * User settings API (mounted at /api/v1/settings, all endpoints require auth).
 *
 * - GET /languages  → my four language settings + the honest language catalog
 * - PUT /languages  → validate + upsert the four settings (partial updates
 *                     allowed: only provided fields are changed)
 * - GET /communication-profile → my communication profile (defaults when
 *                     no row exists yet)
 * - PUT /communication-profile → validate + upsert the profile (partial
 *                     updates allowed)
 * - GET /memory     → my explicit memory items, newest first
 * - POST /memory    → add one memory item (secret-looking content rejected)
 * - PATCH /memory/:id → edit one of my memory items (404 for foreign rows)
 * - DELETE /memory/:id → hard-delete one of my memory items
 * - DELETE /memory  → hard-delete ALL of my memory items
 * - GET /memory/context → derived memory context (explicit items + recent
 *                     sessions/chats recap), as the AI sees it
 *
 * Memory privacy: only user-authored items are stored; session context
 * is derived at read time and never stored; deletes are hard deletes.
 * See server/lib/memory.ts.
 */
import { Router } from "express";
import type { Request } from "express";
import { eq } from "drizzle-orm";
import { db } from "../../drizzle/db.js";
import {
  userCommunicationProfiles,
  userLanguageSettings,
  userMemoryItems,
} from "../../drizzle/schema.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import {
  DEFAULT_LANGUAGE_SETTINGS,
  EVALUATION_LANGUAGE_CODES,
  FEEDBACK_LANGUAGE_CODES,
  INTERVIEW_LANGUAGE_CODES,
  isValidLanguageFor,
  LANGUAGE_SETTING_EXPLANATIONS,
  LANGUAGE_SETTING_KEYS,
  languageSettingError,
  RESPONSE_LANGUAGE_CODES,
  SUPPORTED_LANGUAGE_CODES,
  type LanguageSettingKey,
  type LanguageSettings,
} from "../lib/languages.js";
import { validateCommunicationProfileInput } from "../lib/communicationProfile.js";
import {
  ownsMemoryItem,
  validateMemoryItemInput,
  validateMemoryItemPatch,
} from "../lib/memory.js";
import {
  buildUserMemoryContext,
  findMemoryItem,
  loadCommunicationProfile,
  loadMemoryItems,
  toDbProfileInsert,
  toDbProfilePatch,
  toPublicMemoryItem,
} from "../lib/profileStore.js";

const router = Router();

function userIdOf(req: Request): number | null {
  return req.user?.id ?? null;
}

function parseIdParam(raw: string | string[]): number | null {
  const s = Array.isArray(raw) ? raw[0] : raw;
  const id = Number(s);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function toPublicSettings(row: typeof userLanguageSettings.$inferSelect): LanguageSettings {
  return {
    interviewLanguage: row.interviewLanguage,
    responseLanguage: row.responseLanguage,
    feedbackLanguage: row.feedbackLanguage,
    evaluationLanguage: row.evaluationLanguage,
  };
}

async function loadSettings(userId: number): Promise<LanguageSettings> {
  const rows = await db
    .select()
    .from(userLanguageSettings)
    .where(eq(userLanguageSettings.userId, userId))
    .limit(1);
  return rows[0] ? toPublicSettings(rows[0]) : { ...DEFAULT_LANGUAGE_SETTINGS };
}

// ---------------------------------------------------------------------------
// GET /languages — my settings + the honest catalog
// ---------------------------------------------------------------------------

router.get(
  "/languages",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const settings = await loadSettings(userId);
    res.status(200).json({
      settings,
      catalog: SUPPORTED_LANGUAGE_CODES,
      explanations: LANGUAGE_SETTING_EXPLANATIONS,
      // Honest per-setting options: the UI offers exactly what exists.
      allowed: {
        interviewLanguage: [...INTERVIEW_LANGUAGE_CODES],
        responseLanguage: [...RESPONSE_LANGUAGE_CODES],
        feedbackLanguage: [...FEEDBACK_LANGUAGE_CODES],
        evaluationLanguage: [...EVALUATION_LANGUAGE_CODES],
      } satisfies Record<LanguageSettingKey, string[]>,
    });
  })
);

// ---------------------------------------------------------------------------
// PUT /languages — validate + upsert (partial updates allowed)
// ---------------------------------------------------------------------------

router.put(
  "/languages",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    if (typeof req.body !== "object" || req.body === null) {
      res.status(400).json({ error: "Invalid request body." });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const updates: Partial<LanguageSettings> = {};
    for (const key of LANGUAGE_SETTING_KEYS) {
      const value = body[key];
      if (value === undefined || value === null) continue;
      if (!isValidLanguageFor(key, value)) {
        res.status(400).json({ error: languageSettingError(key as LanguageSettingKey) });
        return;
      }
      updates[key] = value as string;
    }
    if (Object.keys(updates).length === 0) {
      res.status(400).json({ error: "Provide at least one language setting to update." });
      return;
    }

    const existing = await db
      .select()
      .from(userLanguageSettings)
      .where(eq(userLanguageSettings.userId, userId))
      .limit(1);

    if (existing[0]) {
      await db
        .update(userLanguageSettings)
        .set(updates)
        .where(eq(userLanguageSettings.userId, userId));
    } else {
      await db.insert(userLanguageSettings).values({
        userId,
        ...DEFAULT_LANGUAGE_SETTINGS,
        ...updates,
      });
    }

    const settings = await loadSettings(userId);
    res.status(200).json({ settings });
  })
);

// ---------------------------------------------------------------------------
// Batch F — communication profile
// ---------------------------------------------------------------------------

// GET /communication-profile — my profile, or the defaults when no row
// exists yet (a user who never opens the page gets today's behaviour).
router.get(
  "/communication-profile",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const profile = await loadCommunicationProfile(userId);
    res.status(200).json({ profile });
  })
);

// PUT /communication-profile — validate + upsert (partial updates
// allowed: only provided fields are changed).
router.put(
  "/communication-profile",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const checked = validateCommunicationProfileInput(req.body);
    if (!checked.ok || !checked.value) {
      res.status(400).json({ error: checked.error ?? "Invalid input." });
      return;
    }
    const updates = checked.value;

    const existing = await db
      .select()
      .from(userCommunicationProfiles)
      .where(eq(userCommunicationProfiles.userId, userId))
      .limit(1);

    if (existing[0]) {
      await db
        .update(userCommunicationProfiles)
        .set(toDbProfilePatch(updates))
        .where(eq(userCommunicationProfiles.userId, userId));
    } else {
      await db
        .insert(userCommunicationProfiles)
        .values(toDbProfileInsert(userId, updates));
    }

    const profile = await loadCommunicationProfile(userId);
    res.status(200).json({ profile });
  })
);

// ---------------------------------------------------------------------------
// Batch F — explicit memory
// ---------------------------------------------------------------------------

// GET /memory — my items, newest first.
router.get(
  "/memory",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const items = await loadMemoryItems(userId);
    res.status(200).json({ items: items.map(toPublicMemoryItem) });
  })
);

// GET /memory/context — the derived context exactly as the AI sees it:
// my explicit items plus a recap of recent sessions and chats. Read-only.
router.get(
  "/memory/context",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const context = await buildUserMemoryContext(userId);
    res.status(200).json({ context });
  })
);

// POST /memory — add one item. Secret-looking content is rejected.
router.post(
  "/memory",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const checked = validateMemoryItemInput(req.body);
    if (!checked.ok || !checked.value) {
      res.status(400).json({ error: checked.error ?? "Invalid input." });
      return;
    }
    await db.insert(userMemoryItems).values({
      userId,
      ...checked.value,
    });
    // Newest first: the item just inserted is items[0].
    const items = await loadMemoryItems(userId);
    const created = items[0] ?? null;
    res.status(201).json({
      item: created ? toPublicMemoryItem(created) : null,
    });
  })
);

// PATCH /memory/:id — edit one of my items (404 for foreign rows).
router.patch(
  "/memory/:id",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const id = parseIdParam(req.params.id);
    if (id === null) {
      res.status(404).json({ error: "Memory item not found." });
      return;
    }
    const item = await findMemoryItem(id);
    if (!ownsMemoryItem(item, userId)) {
      res.status(404).json({ error: "Memory item not found." });
      return;
    }
    const checked = validateMemoryItemPatch(req.body);
    if (!checked.ok || !checked.value) {
      res.status(400).json({ error: checked.error ?? "Invalid input." });
      return;
    }
    await db
      .update(userMemoryItems)
      .set(checked.value)
      .where(eq(userMemoryItems.id, id));
    const updated = await findMemoryItem(id);
    res.status(200).json({
      item: updated ? toPublicMemoryItem(updated) : null,
    });
  })
);

// DELETE /memory — hard-delete ALL of my items. Registered before
// /memory/:id so the literal path is never shadowed.
router.delete(
  "/memory",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    await db
      .delete(userMemoryItems)
      .where(eq(userMemoryItems.userId, userId));
    res.status(200).json({ ok: true });
  })
);

// DELETE /memory/:id — hard-delete one of my items (404 for foreign rows).
router.delete(
  "/memory/:id",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const id = parseIdParam(req.params.id);
    if (id === null) {
      res.status(404).json({ error: "Memory item not found." });
      return;
    }
    const item = await findMemoryItem(id);
    if (!ownsMemoryItem(item, userId)) {
      res.status(404).json({ error: "Memory item not found." });
      return;
    }
    await db.delete(userMemoryItems).where(eq(userMemoryItems.id, id));
    res.status(200).json({ ok: true });
  })
);

export default router;
