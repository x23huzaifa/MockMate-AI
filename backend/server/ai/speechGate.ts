/**
 * Speech gate — our own "is he talking?" detector for the live call.
 *
 * Why this exists (P0 voice bug, 2026-11-24 laptop test: screen stuck on
 * "Listening", his spoken words never reached the transcript, typed answers
 * got an instant reply): on gemini-3.8-live the server-side automatic voice
 * activity detection (VAD) does not start a turn, so streamed mic audio is
 * accepted and silently ignored while text still works. The documented fix
 * is to switch Google's automatic VAD off and mark each spoken answer
 * ourselves with activityStart … audio … activityEnd.
 *
 * How it works (pure, no I/O, easy to test):
 * - Input: the browser's ~100 ms chunks of 16 kHz 16-bit mono PCM.
 * - Loudness (RMS) of each chunk is compared with a threshold that adapts
 *   to the room noise (noise floor × 3, never below MIN_THRESHOLD).
 * - Speech starts after START_CHUNKS loud chunks in a row; the few chunks
 *   before that (pre-roll) are sent too, so the first syllable is not lost.
 * - Speech ends after END_SILENCE_MS of quiet (Google advises ≥ 500 ms so
 *   answers are not cut into pieces), or after MAX_UTTERANCE_MS for sure.
 * - While Sara is speaking the threshold is raised, so her own voice coming
 *   back through the speakers is not taken as his answer; talking clearly
 *   over her still interrupts her (barge-in).
 */

/**
 * Who decides when his spoken answer starts and ends:
 * - "manual" (default): our SpeechGate (server/ai/speechGate.ts) sends
 *   activityStart / activityEnd and Google's automatic VAD is switched off.
 *   Needed on gemini-3.8-live, whose automatic VAD does not start a turn
 *   from streamed audio (P0 bug: stuck on "Listening", typed works).
 * - "auto": Google's automatic VAD (older behaviour). Set LIVE_VAD=auto.
 */
export type LiveVadMode = "manual" | "auto";
export function liveVadMode(env: NodeJS.ProcessEnv = process.env): LiveVadMode {
  return (env.LIVE_VAD ?? "").trim().toLowerCase() === "auto" ? "auto" : "manual";
}

export const CHUNK_MS = 100;
export const START_CHUNKS = 2;
export const PREROLL_CHUNKS = 3;
export const END_SILENCE_MS = 900;
export const MAX_UTTERANCE_MS = 60_000;
/** RMS (0..1) below this is never speech, however quiet the room. */
export const MIN_THRESHOLD = 0.012;
/** Threshold = noise floor × this. */
export const NOISE_FACTOR = 3;
/** Threshold × this while Sara's voice is playing (echo guard). */
export const SPEAKING_FACTOR = 2.5;

export type GateEvent =
  | { type: "start"; preroll: Buffer[] }
  | { type: "audio"; chunk: Buffer }
  | { type: "end"; durationMs: number; reason: "silence" | "max" | "flush" };

/** Loudness 0..1 of 16-bit little-endian PCM. */
export function pcm16Rms(bytes: Buffer): number {
  const n = Math.floor(bytes.length / 2);
  if (n === 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const s = bytes.readInt16LE(i * 2) / 0x8000;
    sum += s * s;
  }
  return Math.sqrt(sum / n);
}

function chunkMs(bytes: Buffer): number {
  // 16 000 samples/s × 2 bytes = 32 bytes per ms.
  return Math.max(1, Math.round(bytes.length / 32));
}

export class SpeechGate {
  private active = false;
  private loudRun = 0;
  private quietMs = 0;
  private spokenMs = 0;
  private preroll: Buffer[] = [];
  private noise = 0.004;
  /** Set by the call while Sara's audio is streaming. */
  saraSpeaking = false;

  get speaking(): boolean {
    return this.active;
  }

  threshold(): number {
    const base = Math.max(MIN_THRESHOLD, this.noise * NOISE_FACTOR);
    return this.saraSpeaking ? base * SPEAKING_FACTOR : base;
  }

  /** One mic chunk in; zero or more events out. */
  push(chunk: Buffer): GateEvent[] {
    const level = pcm16Rms(chunk);
    const ms = chunkMs(chunk);
    const loud = level >= this.threshold();
    const out: GateEvent[] = [];

    if (!this.active) {
      if (loud) {
        this.loudRun += 1;
      } else {
        this.loudRun = 0;
        // Learn the room noise only while nobody is talking.
        this.noise = this.noise * 0.95 + level * 0.05;
      }
      this.preroll.push(chunk);
      if (this.preroll.length > PREROLL_CHUNKS + START_CHUNKS) this.preroll.shift();
      if (this.loudRun >= START_CHUNKS) {
        this.active = true;
        this.quietMs = 0;
        this.spokenMs = this.preroll.reduce((t, c) => t + chunkMs(c), 0);
        out.push({ type: "start", preroll: this.preroll });
        this.preroll = [];
        this.loudRun = 0;
      }
      return out;
    }

    out.push({ type: "audio", chunk });
    this.spokenMs += ms;
    this.quietMs = loud ? 0 : this.quietMs + ms;
    if (this.quietMs >= END_SILENCE_MS) out.push(this.stop("silence"));
    else if (this.spokenMs >= MAX_UTTERANCE_MS) out.push(this.stop("max"));
    return out;
  }

  /** Close an open answer now (hang-up, reconnect). Null if none open. */
  flush(): GateEvent | null {
    return this.active ? this.stop("flush") : null;
  }

  private stop(reason: "silence" | "max" | "flush"): GateEvent {
    const durationMs = this.spokenMs;
    this.active = false;
    this.quietMs = 0;
    this.spokenMs = 0;
    this.loudRun = 0;
    this.preroll = [];
    return { type: "end", durationMs, reason };
  }
}
