/**
 * CV API — POST / | GET / | GET /:id | GET /:id/download | PATCH /:id | DELETE /:id
 * (mounted at /api/v1/cvs, all endpoints require authentication).
 *
 * Upload flow: multipart "cv" field → multer (memory, 5 MB cap) → magic-byte
 * type detection (never extension/MIME) + DOCX archive validation
 * (word/document.xml + [Content_Types].xml must be present) → per-user
 * rate limit (10/hr) + quota (20 CVs / 100 MB) → private on-disk storage →
 * text extraction + rules-based parsing. The row moves
 * uploaded → processing → ready, or → failed with a sanitized errorMessage.
 *
 * Response shapes follow the project convention: success → { cv } / { cvs }
 * / { ok: true }; errors → { error: "<message>" }. Per-CV endpoints return
 * 404 "CV not found." for both missing rows and other users' rows (no IDOR
 * leak). `storedPath` is never exposed.
 */
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { desc, eq } from "drizzle-orm";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import multer from "multer";
import { db } from "../../drizzle/db.js";
import { cvs, userProfiles } from "../../drizzle/schema.js";
import type { Cv, CvFields, CvParsedPayload } from "../../drizzle/schema.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { extractCvText, parseCvText } from "../lib/cvParser.js";
import { createRateLimiter } from "../lib/rateLimit.js";
import {
  CV_MAX_BYTES,
  CV_MIME_TYPES,
  buildStoredPath,
  detectCvType,
  isValidDocxArchive,
  ownsCv,
  resolveStoredPath,
} from "../lib/cvFiles.js";
import { validateCorrections } from "../lib/cvValidation.js";
import { aiStatus, getQuestionProvider } from "../ai/index.js";
import {
  AIConfigError,
  AIError,
  AINotSupportedError,
  AIQuotaExceededError,
} from "../ai/errors.js";

const router = Router();

/** Task 05 (H-11): CV AI review — 10 analyses per hour per user. */
export const CV_ANALYZE_RATE_LIMIT_MAX_HITS = 10;
export const CV_ANALYZE_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour
export const cvAnalyzeLimiter = createRateLimiter(
  CV_ANALYZE_RATE_LIMIT_MAX_HITS,
  CV_ANALYZE_RATE_LIMIT_WINDOW_MS
);
export const CV_ANALYZE_RATE_KEY_PREFIX = "cv-analyze";

/** 503 payload when CV analysis needs a real provider — honest, actionable. */
export function analyzeUnconfiguredBody(): { error: string; hint: string } {
  return {
    error: "AI CV review requires a configured AI provider.",
    hint: "Set AI_PROVIDER=gemini and GEMINI_API_KEY in .env — see README.md.",
  };
}

/**
 * Effective CV fields for analysis/import: the user's corrections win,
 * otherwise the parser output (confidence label stripped — it is not a
 * field). Null when the CV has no extracted details at all.
 */
export function effectiveCvFields(row: {
  parsedJson: CvParsedPayload | null;
  userCorrectedJson: CvFields | null;
}): CvFields | null {
  if (row.userCorrectedJson) return row.userCorrectedJson;
  if (!row.parsedJson) return null;
  const { confidence: _confidence, ...fields } = row.parsedJson;
  return fields;
}

/**
 * Plain-text rendering of the effective fields for the provider's
 * analyzeCV call. Only facts the parser found or the user confirmed —
 * nothing invented. Empty string when there is nothing to say.
 */
export function buildCvAnalysisText(fields: CvFields): string {
  const lines: string[] = [];
  if (fields.name) lines.push(`Name: ${fields.name}`);
  if (fields.email) lines.push(`Email: ${fields.email}`);
  if (fields.phone) lines.push(`Phone: ${fields.phone}`);
  if (fields.experienceYears !== null && fields.experienceYears !== undefined)
    lines.push(
      `Years of experience: ${fields.experienceYears}`
    );
  if (fields.skills.length > 0)
    lines.push(`Skills: ${fields.skills.join(", ")}`);
  if (fields.education.length > 0)
    lines.push(`Education: ${fields.education.join("; ")}`);
  return lines.join("\n");
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: CV_MAX_BYTES },
});

// ---------------------------------------------------------------------------
// Task 05 (M-B9): upload rate limit + per-user storage quota.
// A single user could otherwise upload unlimited 5 MB CVs and fill the
// disk (no quota existed before this change). Both guards sit in the
// POST handler, checked AFTER file/type validation (invalid requests
// consume no quota) and BEFORE the file is written or a row inserted.
// - Rate: 10 uploads / hour / user (same fixed-window limiter style as
//   the interview/chat limiters in server/lib/rateLimit.ts).
// - Quota: max 20 CVs per user AND max 100 MB total stored bytes per
//   user. Failed rows still count: their file is still on disk until
//   the user deletes the CV. Both rejections are 400/429 with a clear
//   message telling the user to delete old CVs; there is no automatic
//   ageing — deleting another user's data silently would be worse.
// ---------------------------------------------------------------------------

export const CV_UPLOAD_RATE_LIMIT_MAX_HITS = 10;
export const CV_UPLOAD_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour

export const cvUploadLimiter = createRateLimiter(
  CV_UPLOAD_RATE_LIMIT_MAX_HITS,
  CV_UPLOAD_RATE_LIMIT_WINDOW_MS
);

/** Maximum CV rows per user (any status — see note above). */
export const CV_MAX_COUNT_PER_USER = 20;
/** Maximum total stored bytes per user across all their CVs. */
export const CV_MAX_TOTAL_BYTES_PER_USER = 100 * 1024 * 1024; // 100 MB

/**
 * Task 05 (L-5): parser errors map to a FIXED set of safe messages.
 * Library error text (pdf-parse / mammoth internals, file paths) is
 * never stored in `errorMessage` and never returned to the client —
 * the previous code sliced `err.message` to 200 chars and stored it
 * verbatim. The type of the file is enough to pick the message; the
 * underlying error is logged server-side by asyncHandler.
 */
export const CV_PARSE_ERROR_MESSAGES = {
  pdf: "Could not read this PDF file. It may be damaged or password-protected.",
  docx: "Could not read this DOCX file. It may be damaged or in an unsupported format.",
  generic: "Could not parse this file. Try a different PDF or DOCX file.",
  noText:
    "This file has no readable text — it looks like a scanned image or photo. Please upload a text-based PDF or DOCX (for example, export your CV from Word or Google Docs as PDF).",
} as const;

/** Below this many letters/digits the file is treated as image-only (scanned). */
export const CV_MIN_TEXT_CHARS = 20;

/** Thrown when a CV opens fine but holds no readable text (scanned/photo). */
export class CvNoTextError extends Error {
  constructor() {
    super("cv has no extractable text");
    this.name = "CvNoTextError";
  }
}

export function hasReadableCvText(text: string): boolean {
  return (text.match(/[\p{L}\p{N}]/gu) ?? []).length >= CV_MIN_TEXT_CHARS;
}

export function mapCvParseError(
  err: unknown,
  type: "pdf" | "docx"
): string {
  if (err instanceof CvNoTextError) return CV_PARSE_ERROR_MESSAGES.noText;
  return CV_PARSE_ERROR_MESSAGES[type] ?? CV_PARSE_ERROR_MESSAGES.generic;
}

/** multer wrapper: oversized files → 413 JSON instead of a 500. */
function singleCvUpload(req: Request, res: Response, next: NextFunction): void {
  upload.single("cv")(req, res, (err: unknown) => {
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        res
          .status(413)
          .json({ error: "File too large. Maximum size is 5 MB." });
        return;
      }
      res.status(400).json({ error: "File upload failed." });
      return;
    }
    if (err) {
      next(err as Error);
      return;
    }
    next();
  });
}

function userIdOf(req: Request): number | null {
  return req.user?.id ?? null;
}

function parseIdParam(raw: string | string[]): number | null {
  const s = Array.isArray(raw) ? raw[0] : raw;
  const id = Number(s);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** Public CV shape — storedPath is deliberately omitted. */
function toPublicCv(row: Cv) {
  return {
    id: row.id,
    originalFilename: row.originalFilename,
    mimeType: row.mimeType,
    fileSize: row.fileSize,
    status: row.status,
    parsedJson: row.parsedJson,
    userCorrectedJson: row.userCorrectedJson,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function findCv(id: number): Promise<Cv | null> {
  const rows = await db.select().from(cvs).where(eq(cvs.id, id)).limit(1);
  return rows[0] ?? null;
}

function absoluteStoredPath(storedPath: string): string {
  return resolveStoredPath(storedPath);
}

// ---------------------------------------------------------------------------
// POST / — upload a CV (PDF/DOCX, magic-byte validated, ≤ 5 MB)
// ---------------------------------------------------------------------------

router.post(
  "/",
  requireAuth,
  singleCvUpload,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const file = req.file;
    if (!file || file.size === 0) {
      res
        .status(400)
        .json({ error: "No file uploaded. Attach a PDF or DOCX CV." });
      return;
    }

    const detected = detectCvType(file.buffer);
    if (!detected) {
      res.status(400).json({
        error: "Unsupported file type. Only PDF and DOCX files are accepted.",
      });
      return;
    }

    // Task 05 (L-2): ZIP magic alone is not a DOCX — an XLSX/JAR/APK
    // shares it. Require the OOXML package shape (word/document.xml +
    // [Content_Types].xml) before accepting the file as DOCX.
    if (detected === "docx" && !isValidDocxArchive(file.buffer)) {
      res.status(400).json({
        error:
          "Unsupported file type. Only PDF and DOCX files are accepted.",
      });
      return;
    }

    // Task 05 (M-B9): rate limit (10/hr/user), then quota — both after
    // validation, so invalid uploads consume neither.
    const uploadKey = `cvs:upload:${userId}`;
    if (cvUploadLimiter.isLimited(uploadKey)) {
      res.set(
        "Retry-After",
        String(cvUploadLimiter.retryAfterSeconds(uploadKey))
      );
      res.status(429).json({
        error: "Too many CV uploads. Please wait a while before trying again.",
      });
      return;
    }

    const existing = await db
      .select()
      .from(cvs)
      .where(eq(cvs.userId, userId));
    if (existing.length >= CV_MAX_COUNT_PER_USER) {
      res.status(400).json({
        error:
          "CV limit reached (20 CVs). Delete an old CV before uploading a new one.",
      });
      return;
    }
    const storedBytes = existing.reduce((sum, row) => sum + row.fileSize, 0);
    if (storedBytes + file.size > CV_MAX_TOTAL_BYTES_PER_USER) {
      res.status(400).json({
        error:
          "Storage limit reached (100 MB total). Delete an old CV before uploading a new one.",
      });
      return;
    }
    cvUploadLimiter.record(uploadKey);

    const originalFilename = (file.originalname || "upload").slice(0, 255);
    const storedPath = buildStoredPath(userId, detected);
    const absolutePath = absoluteStoredPath(storedPath);
    // Task 05 (L-5): async writes — the old fs.writeFileSync blocked
    // the event loop for the whole upload.
    await mkdir(path.dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, file.buffer);

    await db.insert(cvs).values({
      userId,
      originalFilename,
      storedPath,
      mimeType: CV_MIME_TYPES[detected],
      fileSize: file.size,
      status: "uploaded",
    });
    // Re-select by the unique stored path (same version-proof pattern as
    // auth.ts — no reliance on driver insertId).
    const created = (
      await db.select().from(cvs).where(eq(cvs.storedPath, storedPath)).limit(1)
    )[0];
    if (!created) {
      res.status(500).json({ error: "Internal server error." });
      return;
    }

    await db
      .update(cvs)
      .set({ status: "processing" })
      .where(eq(cvs.id, created.id));

    try {
      const rawText = await extractCvText(file.buffer, detected);
      // Guide C-2 (verified): a scanned/photo CV used to be saved as
      // "ready" with empty fields; now it fails with a clear message.
      if (!hasReadableCvText(rawText)) throw new CvNoTextError();
      const parsed = parseCvText(rawText);
      await db
        .update(cvs)
        .set({
          status: "ready",
          parsedJson: { ...parsed.fields, confidence: parsed.confidence },
          errorMessage: null,
        })
        .where(eq(cvs.id, created.id));
    } catch (err) {
      // Task 05 (L-5): fixed safe message only — never library text.
      await db
        .update(cvs)
        .set({ status: "failed", errorMessage: mapCvParseError(err, detected) })
        .where(eq(cvs.id, created.id));
    }

    const final = await findCv(created.id);
    if (!final) {
      res.status(500).json({ error: "Internal server error." });
      return;
    }
    res.status(201).json({ cv: toPublicCv(final) });
  })
);

// ---------------------------------------------------------------------------
// GET / — list my CVs (newest first)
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
      .from(cvs)
      .where(eq(cvs.userId, userId))
      .orderBy(desc(cvs.createdAt));
    // Profile dashboard default CV: only honoured while that CV is ready.
    let defaultCvId: number | null = null;
    try {
      const profileRows = await db
        .select({ defaultCvId: userProfiles.defaultCvId })
        .from(userProfiles)
        .where(eq(userProfiles.userId, userId))
        .limit(1);
      const wanted = profileRows[0]?.defaultCvId ?? null;
      if (wanted !== null && rows.some((r) => r.id === wanted && r.status === "ready")) {
        defaultCvId = wanted;
      }
    } catch {
      defaultCvId = null; // pre-migration DB: list still works, no default
    }
    res.status(200).json({ cvs: rows.map(toPublicCv), defaultCvId });
  })
);

// ---------------------------------------------------------------------------
// GET /:id — one of my CVs (404 for missing OR other users' — no IDOR)
// ---------------------------------------------------------------------------

router.get(
  "/:id",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    const id = parseIdParam(req.params.id);
    if (userId === null || id === null) {
      res.status(userId === null ? 401 : 404).json({
        error: userId === null ? "Unauthorized" : "CV not found.",
      });
      return;
    }
    const row = await findCv(id);
    if (!ownsCv(row, userId)) {
      res.status(404).json({ error: "CV not found." });
      return;
    }
    res.status(200).json({ cv: toPublicCv(row) });
  })
);

// ---------------------------------------------------------------------------
// GET /:id/download — download my uploaded CV file (owner only, 2026-12-15
// profile dashboard). The stored path itself is never exposed; Express
// streams the private file with the original filename.
// ---------------------------------------------------------------------------

router.get(
  "/:id/download",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    const id = parseIdParam(req.params.id);
    if (userId === null || id === null) {
      res.status(userId === null ? 401 : 404).json({
        error: userId === null ? "Unauthorized" : "CV not found.",
      });
      return;
    }
    const row = await findCv(id);
    if (!ownsCv(row, userId)) {
      res.status(404).json({ error: "CV not found." });
      return;
    }
    const filename = row.originalFilename.replace(/[\r\n"]/g, "_") || "cv";
    res.download(absoluteStoredPath(row.storedPath), filename, (err) => {
      if (err && !res.headersSent) {
        res.status(404).json({ error: "CV file not found." });
      }
    });
  })
);

// ---------------------------------------------------------------------------
// PATCH /:id — save corrected fields (validated, merged over previous)
// ---------------------------------------------------------------------------

router.patch(
  "/:id",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    const id = parseIdParam(req.params.id);
    if (userId === null || id === null) {
      res.status(userId === null ? 401 : 404).json({
        error: userId === null ? "Unauthorized" : "CV not found.",
      });
      return;
    }
    const row = await findCv(id);
    if (!ownsCv(row, userId)) {
      res.status(404).json({ error: "CV not found." });
      return;
    }

    const checked = validateCorrections(req.body);
    if (!checked.ok) {
      res.status(400).json({ error: checked.error });
      return;
    }

    const cv = row;
    const base: CvFields = {
      name: null,
      email: null,
      phone: null,
      skills: [],
      education: [],
      experienceYears: null,
      ...(cv.userCorrectedJson ?? {}),
    };
    if (!cv.userCorrectedJson && cv.parsedJson) {
      // Seed the correction form with the parser output (minus confidence).
      const p = cv.parsedJson;
      base.name = p.name;
      base.email = p.email;
      base.phone = p.phone;
      base.skills = p.skills;
      base.education = p.education;
      base.experienceYears = p.experienceYears;
    }
    const merged: CvFields = { ...base, ...checked.value };

    await db
      .update(cvs)
      .set({ userCorrectedJson: merged })
      .where(eq(cvs.id, id));

    const updated = await findCv(id);
    if (!updated) {
      res.status(404).json({ error: "CV not found." });
      return;
    }
    res.status(200).json({ cv: toPublicCv(updated) });
  })
);

// ---------------------------------------------------------------------------
// POST /:id/analyze — Task 05 (H-11): AI review of one of my CVs.
// Ownership-checked (404 for missing OR other users' rows), rate-limited
// to 10/hr per user. Calls the provider's analyzeCV (Gemini when
// configured); the template provider throws AINotSupportedError → honest
// 503, never a faked review.
// ---------------------------------------------------------------------------

router.post(
  "/:id/analyze",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    const id = parseIdParam(req.params.id);
    if (userId === null || id === null) {
      res.status(userId === null ? 401 : 404).json({
        error: userId === null ? "Unauthorized" : "CV not found.",
      });
      return;
    }
    const row = await findCv(id);
    if (!ownsCv(row, userId)) {
      res.status(404).json({ error: "CV not found." });
      return;
    }
    const rateKey = `${CV_ANALYZE_RATE_KEY_PREFIX}:${userId}`;
    if (cvAnalyzeLimiter.isLimited(rateKey)) {
      res.set(
        "Retry-After",
        String(cvAnalyzeLimiter.retryAfterSeconds(rateKey))
      );
      res.status(429).json({
        error:
          "Too many AI review requests. Please wait a while before trying again.",
      });
      return;
    }
    const fields = effectiveCvFields(row);
    const cvText = fields ? buildCvAnalysisText(fields) : "";
    if (!cvText) {
      res.status(400).json({
        error:
          "This CV has no extracted details to review yet. Correct its fields first, or re-upload a CV that parses.",
      });
      return;
    }

    const provider = getQuestionProvider();
    if (typeof provider.analyzeCV !== "function") {
      res.status(503).json(analyzeUnconfiguredBody());
      return;
    }
    cvAnalyzeLimiter.record(rateKey);
    try {
      const analysis = await provider.analyzeCV({ cvText });
      res.status(200).json({
        analysis,
        provider: aiStatus().provider,
      });
    } catch (err) {
      if (err instanceof AINotSupportedError || err instanceof AIConfigError) {
        res.status(503).json(analyzeUnconfiguredBody());
        return;
      }
      if (err instanceof AIQuotaExceededError) {
        res.status(429).json({
          error: "AI is busy right now. Try again in a moment.",
        });
        return;
      }
      if (err instanceof AIError) {
        res.status(502).json({
          error: "The AI provider returned an unusable response. Try again.",
        });
        return;
      }
      throw err;
    }
  })
);

// ---------------------------------------------------------------------------
// DELETE /:id — delete the stored file and the row
// ---------------------------------------------------------------------------

router.delete(
  "/:id",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    const id = parseIdParam(req.params.id);
    if (userId === null || id === null) {
      res.status(userId === null ? 401 : 404).json({
        error: userId === null ? "Unauthorized" : "CV not found.",
      });
      return;
    }
    const row = await findCv(id);
    if (!ownsCv(row, userId)) {
      res.status(404).json({ error: "CV not found." });
      return;
    }

    // Best-effort file removal; the DB row is the source of truth.
    // Task 05 (L-5): async rm, matching the async write on upload.
    try {
      await rm(absoluteStoredPath(row.storedPath), { force: true });
    } catch {
      // fall through — still delete the row
    }
    await db.delete(cvs).where(eq(cvs.id, id));
    res.status(200).json({ ok: true });
  })
);

export default router;
