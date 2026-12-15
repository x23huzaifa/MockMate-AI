/**
 * Live interview — client-side pure helpers (no DOM, unit-tested).
 *
 * - Silence auto-send: the answer is sent automatically after the
 *   candidate stops talking for SILENCE_MS. There is no submit button.
 * - Sentence splitter: the streamed reply is spoken sentence by sentence
 *   while the rest is still arriving.
 * - SSE parser: the turn endpoint streams `event:/data:` frames over a
 *   POST response (EventSource cannot POST, so fetch + reader is used).
 */
import { devanagariToUrdu } from "../../../shared/urduScript";

/** Pause after the last recognised word before the answer is sent. */
export const SILENCE_MS = 1800;
/** Ignore "answers" shorter than this (coughs, "uh"). */
export const MIN_ANSWER_CHARS = 2;

export interface SilenceState {
  /** Final (committed) recognised text of the current answer. */
  finalText: string;
  /** Interim (still changing) text — shown live, greyed. */
  interim: string;
  /** Time of the last recognition result, ms; null before any speech. */
  lastHeardAt: number | null;
  /** Time of the FIRST result of this answer (for words per minute, 2026-11-29). */
  firstHeardAt: number | null;
}

export type SilenceEvent =
  | { type: "result"; finalText: string; interim: string; at: number }
  | { type: "reset" };

export function initialSilenceState(): SilenceState {
  return { finalText: "", interim: "", lastHeardAt: null, firstHeardAt: null };
}

/** Reducer for recognition results. `finalText` is the APPENDED final chunk. */
export function silenceReducer(state: SilenceState, ev: SilenceEvent): SilenceState {
  if (ev.type === "reset") return initialSilenceState();
  const finalText = ev.finalText
    ? `${state.finalText} ${ev.finalText}`.replace(/\s+/g, " ").trim()
    : state.finalText;
  return { finalText, interim: ev.interim, lastHeardAt: ev.at, firstHeardAt: state.firstHeardAt ?? ev.at };
}

/** Full text the candidate has said so far (final + interim). */
export function spokenSoFar(state: SilenceState): string {
  return `${state.finalText} ${state.interim}`.replace(/\s+/g, " ").trim();
}

/**
 * Should the answer be sent now? True once the candidate has said
 * something and then stayed silent for `silenceMs`.
 */
export function shouldAutoSend(
  state: SilenceState,
  now: number,
  silenceMs: number = SILENCE_MS
): boolean {
  if (state.lastHeardAt === null) return false;
  if (spokenSoFar(state).length < MIN_ANSWER_CHARS) return false;
  return now - state.lastHeardAt >= silenceMs;
}

/**
 * Split off complete sentences from a growing buffer. Returns the
 * sentences ready to speak and the unfinished rest.
 */
export function takeSpeakableSentences(buffer: string): {
  sentences: string[];
  rest: string;
} {
  const sentences: string[] = [];
  const re = /[^.!?؟۔\n]*[.!?؟۔\n]+(?=\s|$)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(buffer)) !== null) {
    if (m[0].length === 0) {
      re.lastIndex++;
      continue;
    }
    const s = m[0].trim();
    if (s) sentences.push(s);
    last = m.index + m[0].length;
  }
  return { sentences, rest: buffer.slice(last) };
}

export interface SseFrame {
  event: string;
  data: unknown;
}

/** Parse complete SSE frames from a buffer; returns frames + leftover. */
export function parseSseBuffer(buffer: string): { frames: SseFrame[]; rest: string } {
  const frames: SseFrame[] = [];
  const parts = buffer.split(/\r?\n\r?\n/);
  const rest = parts.pop() ?? "";
  for (const part of parts) {
    let event = "message";
    const dataLines: string[] = [];
    for (const line of part.split(/\r?\n/)) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length === 0) continue;
    let data: unknown = dataLines.join("\n");
    try {
      data = JSON.parse(data as string);
    } catch {
      /* keep the raw string */
    }
    frames.push({ event, data });
  }
  return { frames, rest };
}

export type TurnLanguage = "en" | "ur" | "roman-ur";

/** Recognition locale: English by default; Urdu when the interview switched. */
export function recognitionLocaleFor(lang: TurnLanguage): string {
  return lang === "en" ? "en-US" : "ur-PK";
}

/** TTS language for a reply: Urdu script needs an Urdu voice. */
export function ttsLangFor(lang: TurnLanguage, hasUrduVoice: boolean): string {
  if (lang === "ur" && hasUrduVoice) return "ur-PK";
  return "en-US";
}

export type OrbMode = "idle" | "listening" | "thinking" | "speaking";

/** Human label under the orb — honest, no fake progress. */
export function orbLabel(mode: OrbMode): string {
  switch (mode) {
    case "listening":
      return "Listening…";
    case "thinking":
      return "Thinking…";
    case "speaking":
      return "Interviewer speaking";
    default:
      return "";
  }
}

/** Format seconds as m:ss for the call timer. */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function words(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Barge-in guard. While the interviewer is speaking, the mic may pick up
 * the speaker output (echo). A heard phrase counts as the candidate
 * interrupting only if it has at least `minWords` words and most of them
 * are NOT words the interviewer is currently saying.
 */
export function isBargeIn(heard: string, beingSpoken: string, minWords = 3): boolean {
  const h = words(heard);
  if (h.length < minWords) return false;
  const spoken = new Set(words(beingSpoken));
  if (spoken.size === 0) return true;
  const overlap = h.filter((w) => spoken.has(w)).length / h.length;
  return overlap < 0.5;
}

/* ---- returning user: reuse the CV already uploaded (fix 2026-11-21) -- */

export interface CvListItem {
  id: number;
  status: string;
  originalFilename: string;
  createdAt: string | null;
}

/**
 * The CV the interview should reuse: his chosen default CV when it is
 * ready, otherwise the newest one that parsed successfully. Returns null
 * when he has none yet (then the page asks for an upload). Failed /
 * still-processing CVs are never picked.
 */
export function pickLatestReadyCv(
  list: readonly CvListItem[],
  defaultCvId?: number | null
): CvListItem | null {
  if (defaultCvId !== null && defaultCvId !== undefined) {
    const chosen = list.find((cv) => cv.id === defaultCvId && cv.status === "ready");
    if (chosen) return chosen;
  }
  let best: CvListItem | null = null;
  let bestTime = -Infinity;
  for (const cv of list) {
    if (cv.status !== "ready") continue;
    const t = cv.createdAt ? Date.parse(cv.createdAt) : NaN;
    const time = Number.isFinite(t) ? t : cv.id; // fall back to id order
    if (best === null || time > bestTime || (time === bestTime && cv.id > best.id)) {
      best = cv;
      bestTime = time;
    }
  }
  return best;
}

/** End-screen panel text when a list came back empty (never a blank panel). */
export function emptyPanelText(panel: "jobs" | "gap", hasResult: boolean): string {
  // Fix 2026-11-29: the session and its turns are still saved, so the
  // honest next step is to ask again — not to redo the whole interview.
  if (!hasResult) return "Results could not be loaded. Tap Try again above.";
  return panel === "jobs"
    ? "No job matches yet — answer a few questions first."
    : "No skill gap yet — answer a few questions first.";
}

// ---- chat transcript shown during the interview ------------------------

export type ChatSpeaker = "you" | "sara";
export interface ChatLine {
  who: ChatSpeaker;
  text: string;
}

/** Longest typed answer; the server checks the same limit (LIVE_ANSWER_MAX_LENGTH). */
export const TYPED_MAX_LENGTH = 4000;

/** The chat keeps at most this many lines on screen (the server keeps all). */
export const CHAT_MAX_LINES = 200;

/**
 * Add one piece of text to the chat. `piece` = live caption fragments that
 * join the speaker's current line; `turn` = a whole turn (typed answer, or
 * a text-mode reply) that always starts its own line.
 */
export function addToChat(
  lines: readonly ChatLine[],
  who: ChatSpeaker,
  text: string,
  kind: "piece" | "turn"
): ChatLine[] {
  // Never show Hindi letters: Urdu written in Devanagari → Urdu script.
  text = devanagariToUrdu(text);
  if (!text.trim()) return lines as ChatLine[];
  const last = lines[lines.length - 1];
  let next: ChatLine[];
  if (kind === "piece" && last && last.who === who) {
    next = [...lines.slice(0, -1), { who, text: `${last.text}${text}`.replace(/\s+/g, " ") }];
  } else {
    // A streamed piece keeps its trailing space so the next piece joins
    // onto it (fix 2026-11-29: "I'll " + "be" was shown as "I'llbe").
    // A whole turn is trimmed on both sides.
    const clean = text.replace(/\s+/g, " ");
    next = [...lines, { who, text: kind === "piece" ? clean.trimStart() : clean.trim() }];
  }
  return next.length > CHAT_MAX_LINES ? next.slice(next.length - CHAT_MAX_LINES) : next;
}

// ---- end screen: skill gap summary --------------------------------------

export type GapStatus = "missing" | "shown-in-interview" | "on-cv";

/** Skill-gap groups in the order shown (to learn first), empty groups dropped. */
export function groupSkillGap<T extends { status: GapStatus }>(
  items: readonly T[]
): Array<{ status: GapStatus; items: T[] }> {
  const order: GapStatus[] = ["missing", "shown-in-interview", "on-cv"];
  return order
    .map((status) => ({ status, items: items.filter((i) => i.status === status) }))
    .filter((g) => g.items.length > 0);
}

// ---- end screen: score overview (guide B-4, 2026-11-27) -----------------

export interface ResultOverview {
  /** % of the target role's skills he has on the CV or showed live. */
  readiness: number | null;
  toLearn: number;
  topMatch: number | null;
}

/** Honest numbers only, computed from the finish result (no AI score). */
export function resultOverview(r: {
  jobs: Array<{ matchPercent?: number | null }>;
  skillGap: Array<{ status: GapStatus }>;
} | null): ResultOverview | null {
  if (!r) return null;
  const total = r.skillGap.length;
  const have = r.skillGap.filter((x) => x.status !== "missing").length;
  const matches = r.jobs.map((j) => j.matchPercent).filter((m): m is number => typeof m === "number");
  return {
    readiness: total > 0 ? Math.round((have / total) * 100) : null,
    toLearn: total - have,
    topMatch: matches.length > 0 ? Math.max(...matches) : null,
  };
}

/**
 * "29 Nov 2026, 12:20 am"-style label for a past interview, in the
 * browser's own time zone. Invalid dates fall back to an empty string.
 */
export function pastInterviewDate(iso: string, locale = "en-GB", timeZone?: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  });
}

/** Short stat line for a past interview row, e.g. "60% ready · 2 to learn". */
export function pastInterviewStats(r: { readiness: number | null; toLearn: number; answerCount: number | null }): string {
  const parts: string[] = [];
  if (r.readiness !== null) parts.push(`${r.readiness}% ready`);
  parts.push(`${r.toLearn} to learn`);
  if (r.answerCount !== null) parts.push(`${r.answerCount} answer${r.answerCount === 1 ? "" : "s"}`);
  return parts.join(" · ");
}

/** Filler rate is only shown when there is enough text to mean something. */
export const FILLER_MIN_WORDS = 20;
export function showFillerRate(speech: { wordCount: number } | undefined | null): boolean {
  return !!speech && speech.wordCount >= FILLER_MIN_WORDS;
}
