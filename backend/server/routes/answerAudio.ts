/**
 * Answer replay API (mount at /api/v1/answer-audio, auth required).
 * Stores one recorded voice clip per interview answer on the local disk so
 * the candidate can listen to his own answers after the interview.
 * Owner-only: a session that is not yours (or not a live interview) is 404.
 *
 *   PUT    /:sessionId/:index  raw audio body → { index, type, bytes }
 *   GET    /:sessionId         → { indexes: number[] }
 *   GET    /:sessionId/:index  → the audio file
 *   DELETE /:sessionId/:index  → { deleted: boolean }
 *   DELETE /:sessionId         → { deleted: number }
 */
import express, { Router, type NextFunction, type Request, type Response } from "express";
import fs from "node:fs";
import { requireAuth } from "../middleware/requireAuth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import * as store from "../lib/liveInterviewStore.js";
import { LIVE_TITLE_PREFIX } from "../lib/liveInterview.js";
import {
  ANSWER_AUDIO_MIME,
  ANSWER_UPLOAD_ROOT,
  deleteClip,
  deleteSessionClips,
  findClip,
  listClips,
  parseAnswerIndex,
  parsePositiveInt,
  saveClip,
} from "../lib/answerAudio.js";

/** What the ownership check leaves on the request for the handlers. */
interface AudioTarget {
  userId: number;
  sessionId: number;
  index: number | null;
}
type ReqWithTarget = Request & { audioTarget?: AudioTarget };

const NOT_FOUND = { error: "Recording not found." };

/**
 * Build the router. `root` is the folder for the clips; tests pass a temp
 * folder, the app uses the default backend/server/uploads/answers.
 */
export function createAnswerAudioRouter(root: string = ANSWER_UPLOAD_ROOT): Router {
  const router = Router();
  router.use(requireAuth);

  /**
   * Check ids and ownership BEFORE reading any upload body.
   * Bad ids, someone else's session or a non-interview chat → 404.
   */
  const ownSession = (withIndex: boolean) =>
    asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
      const userId = req.user?.id;
      if (!userId) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }
      const sessionId = parsePositiveInt(req.params.sessionId);
      const index = withIndex ? parseAnswerIndex(req.params.index) : null;
      if (!sessionId || (withIndex && index === null)) {
        res.status(404).json(NOT_FOUND);
        return;
      }
      const s = await store.findSession(sessionId);
      if (!s || s.userId !== userId || !s.title.startsWith(LIVE_TITLE_PREFIX)) {
        res.status(404).json(NOT_FOUND);
        return;
      }
      (req as ReqWithTarget).audioTarget = { userId, sessionId, index };
      next();
    });

  const target = (req: Request) => (req as ReqWithTarget).audioTarget as AudioTarget;

  // Upload (or replace) one answer's clip. Body is the raw audio bytes.
  router.put(
    "/:sessionId/:index",
    ownSession(true),
    express.raw({ type: "audio/*", limit: "2mb" }),
    asyncHandler(async (req, res) => {
      const t = target(req);
      if (!Buffer.isBuffer(req.body)) {
        res.status(415).json({ error: "Only audio/webm, audio/ogg or audio/mp4 recordings are accepted." });
        return;
      }
      const r = await saveClip(root, t.userId, t.sessionId, t.index as number, req.get("content-type"), req.body);
      if (!r.ok) {
        res.status(r.status).json({ error: r.error });
        return;
      }
      res.status(201).json({ index: t.index, type: r.type, bytes: r.bytes });
    })
  );

  // Which answers of this session have a recording.
  router.get(
    "/:sessionId",
    ownSession(false),
    asyncHandler(async (req, res) => {
      const t = target(req);
      res.set("Cache-Control", "private, no-store");
      res.json({ indexes: await listClips(root, t.userId, t.sessionId) });
    })
  );

  // Play one recording (streamed from disk).
  router.get(
    "/:sessionId/:index",
    ownSession(true),
    asyncHandler(async (req, res) => {
      const t = target(req);
      const clip = await findClip(root, t.userId, t.sessionId, t.index as number);
      if (!clip) {
        res.status(404).json(NOT_FOUND);
        return;
      }
      res.status(200);
      res.setHeader("Content-Type", ANSWER_AUDIO_MIME[clip.type]);
      res.setHeader("Content-Length", String(clip.size));
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      fs.createReadStream(clip.path)
        .on("error", () => res.destroy())
        .pipe(res);
    })
  );

  router.delete(
    "/:sessionId/:index",
    ownSession(true),
    asyncHandler(async (req, res) => {
      const t = target(req);
      res.json({ deleted: await deleteClip(root, t.userId, t.sessionId, t.index as number) });
    })
  );

  router.delete(
    "/:sessionId",
    ownSession(false),
    asyncHandler(async (req, res) => {
      const t = target(req);
      res.json({ deleted: await deleteSessionClips(root, t.userId, t.sessionId) });
    })
  );

  // Body-reader errors (too big / broken upload) → clean JSON, never a 500.
  router.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    const e = err as { type?: string; status?: number };
    if (res.headersSent) return next(err);
    if (e?.type === "entity.too.large") {
      res.status(413).json({ error: "The recording is too large (max 2 MB per answer)." });
      return;
    }
    if (typeof e?.status === "number" && e.status >= 400 && e.status < 500) {
      res.status(400).json({ error: "The upload could not be read." });
      return;
    }
    next(err);
  });

  return router;
}

export default createAnswerAudioRouter();
