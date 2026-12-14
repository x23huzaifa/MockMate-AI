/**
 * Answer recorder — records the candidate's voice for ONE answer with the
 * browser's MediaRecorder, then uploads it so he can replay it later.
 * Safe everywhere: if the browser has no MediaRecorder (or no supported
 * audio format) it simply records nothing and returns null — never throws.
 */
import { api } from "./api";

/** Same limits as the server (server/lib/answerAudio.ts). */
export const ANSWER_CLIP_MAX_BYTES = 2 * 1024 * 1024;
export const ANSWER_MAX_CLIPS = 40;
/** 32 kbps Opus voice: about 8 minutes fit in 2 MB. */
export const ANSWER_AUDIO_BITRATE = 32_000;
export const ANSWER_AUDIO_BASE = "/api/v1/answer-audio";

/** Formats the server accepts, best first (Chrome/Edge → webm, Firefox → ogg, Safari → mp4). */
export const ANSWER_MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/ogg",
  "audio/mp4",
] as const;

/**
 * Pick the first format this browser can record, or null.
 * `isTypeSupported` is passed in so the choice can be tested without a browser.
 */
export function pickAnswerMimeType(isTypeSupported: ((t: string) => boolean) | undefined): string | null {
  if (typeof isTypeSupported !== "function") return null;
  for (const t of ANSWER_MIME_CANDIDATES) {
    try {
      if (isTypeSupported(t)) return t;
    } catch {
      /* a broken check counts as "not supported" */
    }
  }
  return null;
}

/** True when a finished clip is worth uploading (not empty, not over the cap). */
export function isUploadableClip(blob: { size: number } | null | undefined): boolean {
  return !!blob && blob.size > 0 && blob.size <= ANSWER_CLIP_MAX_BYTES;
}

/** Valid answer index for the server: 0 … 39. */
export function isValidAnswerIndex(index: number): boolean {
  return Number.isInteger(index) && index >= 0 && index < ANSWER_MAX_CLIPS;
}

/** The URL an <audio> element plays (same site, so the login cookie goes with it). */
export function clipUrl(sessionId: number, index: number): string {
  return `${ANSWER_AUDIO_BASE}/${sessionId}/${index}`;
}

/**
 * Records one answer at a time.
 *   const rec = new AnswerRecorder();
 *   rec.start(micStream);          // he starts speaking
 *   const blob = await rec.stop(); // he finished (null = nothing recorded)
 */
export class AnswerRecorder {
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private mimeType = "";

  /** True while an answer is being recorded. */
  get recording(): boolean {
    return this.recorder !== null && this.recorder.state === "recording";
  }

  /** Start recording from the mic stream. Returns false when not possible. */
  start(stream: MediaStream | null | undefined): boolean {
    if (this.recording || !stream) return false;
    const MR = typeof MediaRecorder === "undefined" ? undefined : MediaRecorder;
    if (!MR) return false;
    const mimeType = pickAnswerMimeType(MR.isTypeSupported?.bind(MR));
    if (!mimeType) return false;
    try {
      const rec = new MR(stream, { mimeType, audioBitsPerSecond: ANSWER_AUDIO_BITRATE });
      this.chunks = [];
      this.mimeType = mimeType;
      rec.ondataavailable = (e: BlobEvent) => {
        if (e.data && e.data.size > 0) this.chunks.push(e.data);
      };
      rec.start();
      this.recorder = rec;
      return true;
    } catch {
      this.recorder = null;
      return false;
    }
  }

  /** Stop and get the clip (null when nothing was recorded). Never throws. */
  stop(): Promise<Blob | null> {
    const rec = this.recorder;
    this.recorder = null;
    if (!rec || rec.state === "inactive") return Promise.resolve(null);
    return new Promise((resolve) => {
      const finish = () => {
        const blob = this.chunks.length ? new Blob(this.chunks, { type: this.mimeType }) : null;
        this.chunks = [];
        resolve(blob && blob.size > 0 ? blob : null);
      };
      rec.onstop = finish;
      rec.onerror = () => resolve(null);
      try {
        rec.stop();
      } catch {
        resolve(null);
      }
    });
  }
}

/**
 * Upload one answer's clip. Returns true when saved. Never throws — a failed
 * upload must never break the interview (replay is a nice-to-have).
 */
export async function uploadAnswerClip(sessionId: number, index: number, blob: Blob | null): Promise<boolean> {
  if (!isUploadableClip(blob) || !isValidAnswerIndex(index)) return false;
  try {
    await api(clipUrl(sessionId, index), {
      method: "PUT",
      body: blob,
      // The server checks this type AND the file's first bytes.
      headers: { "Content-Type": blob!.type || "audio/webm" },
    });
    return true;
  } catch {
    return false;
  }
}

/** Answer indexes that have a recording in this session. */
export async function listAnswerClips(sessionId: number): Promise<number[]> {
  const r = await api<{ indexes: number[] }>(`${ANSWER_AUDIO_BASE}/${sessionId}`);
  return Array.isArray(r.indexes) ? r.indexes : [];
}

/** Delete one answer's recording. */
export async function deleteAnswerClip(sessionId: number, index: number): Promise<void> {
  await api(clipUrl(sessionId, index), { method: "DELETE" });
}

/** Delete every recording of this session. */
export async function deleteAllAnswerClips(sessionId: number): Promise<void> {
  await api(`${ANSWER_AUDIO_BASE}/${sessionId}`, { method: "DELETE" });
}
