/**
 * Answer replay storage — one recorded audio clip per interview answer,
 * kept on THIS computer's disk (never in the database, never in the cloud):
 *   backend/server/uploads/answers/<userId>/<sessionId>/<answerIndex>.<webm|ogg|mp4>
 * Type is decided by the file's first bytes (magic bytes), size is capped,
 * and paths are built from positive integers only, so no path traversal.
 */
import fs from "node:fs/promises";
import path from "node:path";

/** 2 MB per clip — about 2 minutes of Opus voice audio. */
export const ANSWER_CLIP_MAX_BYTES = 2 * 1024 * 1024;
/** At most 40 clips per interview: answer indexes 0 … 39. */
export const ANSWER_MAX_CLIPS = 40;
/** Project-root-relative directory. Never served statically. */
export const ANSWER_UPLOAD_ROOT = path.join("backend", "server", "uploads", "answers");

export type AnswerAudioType = "webm" | "ogg" | "mp4";

export const ANSWER_AUDIO_MIME: Record<AnswerAudioType, string> = {
  webm: "audio/webm",
  ogg: "audio/ogg",
  mp4: "audio/mp4",
};
const ALL_TYPES = Object.keys(ANSWER_AUDIO_MIME) as AnswerAudioType[];

/**
 * Map a Content-Type header to an allowed type, or null.
 * "audio/webm;codecs=opus" → "webm". Anything else (video/*, audio/wav …) → null.
 */
export function audioTypeFromMime(mime: unknown): AnswerAudioType | null {
  if (typeof mime !== "string") return null;
  const base = mime.split(";")[0].trim().toLowerCase();
  return ALL_TYPES.find((t) => ANSWER_AUDIO_MIME[t] === base) ?? null;
}

/**
 * Detect the real container from the first bytes:
 * - WebM/Matroska → 1A 45 DF A3
 * - Ogg           → "OggS"
 * - MP4           → "ftyp" at byte 4
 */
export function detectAudioType(buf: Buffer): AnswerAudioType | null {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return "webm";
  if (buf.toString("latin1", 0, 4) === "OggS") return "ogg";
  if (buf.toString("latin1", 4, 8) === "ftyp") return "mp4";
  return null;
}

/** Parse a URL id: a positive whole number only ("5"), else null. */
export function parsePositiveInt(raw: unknown): number | null {
  if (typeof raw !== "string" || !/^[1-9][0-9]{0,15}$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : null;
}

/** Parse an answer index: "0" … "39" only, else null. */
export function parseAnswerIndex(raw: unknown): number | null {
  if (typeof raw !== "string" || !/^(0|[1-9][0-9]?)$/.test(raw)) return null;
  const n = Number(raw);
  return n < ANSWER_MAX_CLIPS ? n : null;
}

function assertIds(userId: number, sessionId: number): void {
  if (!Number.isSafeInteger(userId) || userId <= 0 || !Number.isSafeInteger(sessionId) || sessionId <= 0) {
    throw new Error("answerAudio: ids must be positive integers");
  }
}

/** Folder holding all clips of one interview session. */
export function sessionDir(root: string, userId: number, sessionId: number): string {
  assertIds(userId, sessionId);
  return path.join(root, String(userId), String(sessionId));
}

/** Full path of one clip. Only integers and a fixed extension go into it. */
export function clipPath(root: string, userId: number, sessionId: number, index: number, type: AnswerAudioType): string {
  if (!Number.isInteger(index) || index < 0 || index >= ANSWER_MAX_CLIPS) {
    throw new Error("answerAudio: bad answer index");
  }
  return path.join(sessionDir(root, userId, sessionId), `${index}.${type}`);
}

/** Read a folder, treating "does not exist" as empty. */
async function readDirSafe(dir: string): Promise<string[]> {
  try {
    return await fs.readdir(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

/** Indexes (sorted) that have a stored clip in this session. */
export async function listClips(root: string, userId: number, sessionId: number): Promise<number[]> {
  const names = await readDirSafe(sessionDir(root, userId, sessionId));
  const found = new Set<number>();
  for (const name of names) {
    const m = /^(\d{1,2})\.(webm|ogg|mp4)$/.exec(name);
    if (m && Number(m[1]) < ANSWER_MAX_CLIPS) found.add(Number(m[1]));
  }
  return [...found].sort((a, b) => a - b);
}

/** Find the stored clip for one answer (any allowed extension), or null. */
export async function findClip(
  root: string,
  userId: number,
  sessionId: number,
  index: number
): Promise<{ path: string; type: AnswerAudioType; size: number } | null> {
  for (const type of ALL_TYPES) {
    const p = clipPath(root, userId, sessionId, index, type);
    try {
      const st = await fs.stat(p);
      if (st.isFile()) return { path: p, type, size: st.size };
    } catch {
      /* not this extension */
    }
  }
  return null;
}

/** Delete one answer's clip. Returns true when something was deleted. */
export async function deleteClip(root: string, userId: number, sessionId: number, index: number): Promise<boolean> {
  let deleted = false;
  for (const type of ALL_TYPES) {
    try {
      await fs.unlink(clipPath(root, userId, sessionId, index, type));
      deleted = true;
    } catch {
      /* nothing stored with this extension */
    }
  }
  return deleted;
}

export type SaveClipResult =
  | { ok: true; type: AnswerAudioType; bytes: number }
  | { ok: false; status: 400 | 413 | 415; error: string };

/**
 * Validate and save one clip. Replaces an earlier clip for the same answer
 * (even with another extension). The declared Content-Type must be allowed
 * AND match the magic bytes, so a renamed file is rejected.
 */
export async function saveClip(
  root: string,
  userId: number,
  sessionId: number,
  index: number,
  declaredMime: unknown,
  body: Buffer
): Promise<SaveClipResult> {
  const declared = audioTypeFromMime(declaredMime);
  if (!declared) {
    return { ok: false, status: 415, error: "Only audio/webm, audio/ogg or audio/mp4 recordings are accepted." };
  }
  if (!Buffer.isBuffer(body) || body.length === 0) {
    return { ok: false, status: 400, error: "The recording is empty." };
  }
  if (body.length > ANSWER_CLIP_MAX_BYTES) {
    return { ok: false, status: 413, error: "The recording is too large (max 2 MB per answer)." };
  }
  const real = detectAudioType(body);
  if (!real || real !== declared) {
    return { ok: false, status: 400, error: "The file is not a valid audio recording." };
  }
  const existing = await listClips(root, userId, sessionId);
  if (!existing.includes(index) && existing.length >= ANSWER_MAX_CLIPS) {
    return { ok: false, status: 413, error: "This interview already has the maximum number of recordings." };
  }
  await deleteClip(root, userId, sessionId, index);
  await fs.mkdir(sessionDir(root, userId, sessionId), { recursive: true });
  await fs.writeFile(clipPath(root, userId, sessionId, index, real), body);
  return { ok: true, type: real, bytes: body.length };
}

/** Delete every clip of one session (e.g. when the interview is deleted). */
export async function deleteSessionClips(root: string, userId: number, sessionId: number): Promise<number> {
  const count = (await listClips(root, userId, sessionId)).length;
  await fs.rm(sessionDir(root, userId, sessionId), { recursive: true, force: true });
  return count;
}

/** Delete every clip of one user (e.g. when the account is deleted). */
export async function deleteUserClips(root: string, userId: number): Promise<void> {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error("answerAudio: bad user id");
  await fs.rm(path.join(root, String(userId)), { recursive: true, force: true });
}
