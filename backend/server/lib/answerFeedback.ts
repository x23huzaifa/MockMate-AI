/**
 * Per-answer feedback and speaking numbers for the end screen
 * (fix 2026-11-29, QA P1: the end screen had no feedback per answer and
 * the speech metrics code was not used in the live interview).
 *
 * Everything here is computed from the TEXT of the answers (typed, or
 * speech-to-text). There is no audio analysis. Words per minute is shown
 * only when the browser measured real speaking time (simple voice mode);
 * otherwise it is null and the screen says "not measured".
 *
 * Gemini can replace the template wording of an answer's feedback
 * (parseGeminiFeedback); the counted numbers always come from here.
 */
import { analyzeStar, computeSpeechMetrics } from "./speechMetrics.js";
import { looksLikeGibberish } from "./templateCoach.js";

export interface FeedbackTurn {
  role: "interviewer" | "candidate";
  content: string;
}

/** One answer on the end screen. */
export interface AnswerFeedback {
  /** 1-based answer number. */
  n: number;
  question: string;
  answer: string;
  words: number;
  fillers: number;
  /** STAR parts found in the answer wording (0–4). */
  starScore: number;
  starMissing: Array<"situation" | "task" | "action" | "result">;
  good: string;
  improve: string;
  /** A stronger opening line to say next time (Gemini only). */
  betterLine?: string;
  source: "gemini" | "template";
}

/** Max answers shown (one interview has at most 10 questions). */
export const FEEDBACK_MAX_ANSWERS = 12;
/** Replies shorter than this are small talk ("yes", "hello"), not answers. */
const MIN_ANSWER_WORDS = 3;

/** Question → answer pairs, in order, skipping small talk. */
export function answerPairs(turns: FeedbackTurn[]): Array<{ question: string; answer: string }> {
  const out: Array<{ question: string; answer: string }> = [];
  let lastQuestion = "";
  for (const t of turns) {
    if (t.role === "interviewer") {
      lastQuestion = t.content;
      continue;
    }
    const answer = t.content.trim();
    if (computeSpeechMetrics(answer).wordCount < MIN_ANSWER_WORDS && !/[\u0600-\u06FF]/.test(answer)) continue;
    out.push({ question: lastQuestion, answer });
    if (out.length >= FEEDBACK_MAX_ANSWERS) break;
  }
  return out;
}

/** Does the question ask for a story (where STAR matters)? */
function asksForStory(question: string): boolean {
  return /\b(project|time when|a time|tell me about a|went wrong|example|walk me through|challenge|team)\b/i.test(question);
}

/** Plain-words template feedback for one answer. */
export function templateFeedback(n: number, question: string, answer: string): AnswerFeedback {
  const m = computeSpeechMetrics(answer);
  const star = analyzeStar(answer);
  const story = asksForStory(question);
  const good: string[] = [];
  const improve: string[] = [];

  if (looksLikeGibberish(answer)) {
    improve.push("This did not read as a real answer. Answer in full sentences, even a short one.");
  } else {
    if (m.wordCount < 15) improve.push("Too short — add one real example: what you did and what happened.");
    else if (m.wordCount > 250) improve.push("Quite long — keep the main point in 4 to 6 sentences.");
    else good.push("Good length for an interview answer.");
    if (m.wordCount >= 10 && m.fillerPer100Words >= 5) {
      improve.push(`Cut filler words (${m.fillerCount} here: um, like, basically…).`);
    }
    if (story && m.wordCount >= 15) {
      if (star.score >= 3) good.push("Clear story: what the situation was, what you did and what came of it.");
      if (!star.result) improve.push("Say the result: what changed because of your work (a number if you can).");
      else if (!star.action) improve.push("Say exactly what YOU did, not only the team.");
    }
    if (m.hedgingCount >= 3) improve.push("Sound surer — fewer 'maybe' / 'probably'.");
  }
  return {
    n,
    question: question.slice(0, 240),
    answer: answer.slice(0, 400),
    words: m.wordCount,
    fillers: m.fillerCount,
    starScore: star.score,
    starMissing: star.missing,
    good: good[0] ?? "You answered the question.",
    improve: improve[0] ?? "Keep it up — add a number or a result where you can.",
    source: "template",
  };
}

/** Template feedback for every answer of the interview. */
export function buildAnswerFeedback(turns: FeedbackTurn[]): AnswerFeedback[] {
  return answerPairs(turns).map((p, i) => templateFeedback(i + 1, p.question, p.answer));
}

/** Gemini's wording for one answer (validated). */
export interface GeminiAnswerNote {
  good: string;
  improve: string;
  betterLine?: string;
}

/**
 * Validate the "feedback" array of Gemini's end-of-interview JSON.
 * Returns answer number → note. Bad items are skipped (template stays).
 */
export function parseGeminiFeedback(raw: unknown, answerCount: number): Record<number, GeminiAnswerNote> {
  const out: Record<number, GeminiAnswerNote> = {};
  if (!Array.isArray(raw)) return out;
  for (const item of raw.slice(0, FEEDBACK_MAX_ANSWERS)) {
    const r = (item ?? {}) as Record<string, unknown>;
    const n = Number(r.n);
    if (!Number.isInteger(n) || n < 1 || n > answerCount) continue;
    const good = typeof r.good === "string" ? r.good.trim().slice(0, 200) : "";
    const improve = typeof r.improve === "string" ? r.improve.trim().slice(0, 200) : "";
    if (!good || !improve) continue;
    const better = typeof r.betterLine === "string" ? r.betterLine.trim().slice(0, 240) : "";
    out[n] = better ? { good, improve, betterLine: better } : { good, improve };
  }
  return out;
}

/** Put Gemini's wording on top of the template feedback; numbers stay counted. */
export function mergeFeedback(base: AnswerFeedback[], notes: Record<number, GeminiAnswerNote>): AnswerFeedback[] {
  return base.map((f) => {
    const g = notes[f.n];
    return g ? { ...f, good: g.good, improve: g.improve, ...(g.betterLine ? { betterLine: g.betterLine } : {}), source: "gemini" } : f;
  });
}

/** Speaking time the browser measured (simple voice mode only). */
export interface SpokenTiming {
  spokenWords: number;
  spokenSeconds: number;
}

/** Validate the optional timing the client sends with /finish. */
export function parseSpokenTiming(raw: unknown): SpokenTiming | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const words = Number(r.spokenWords);
  const secs = Number(r.spokenSeconds);
  if (!Number.isFinite(words) || !Number.isFinite(secs)) return null;
  if (words < 0 || words > 20_000 || secs < 0 || secs > 4 * 3600) return null;
  return { spokenWords: Math.round(words), spokenSeconds: Math.round(secs) };
}

/**
 * Words per minute from REAL measured speaking time. Null when there is
 * less than 20 s of measured speech (too little to mean anything).
 */
export function wordsPerMinute(t: SpokenTiming | null): number | null {
  if (!t || t.spokenSeconds < 20 || t.spokenWords < 10) return null;
  return Math.round(t.spokenWords / (t.spokenSeconds / 60));
}
