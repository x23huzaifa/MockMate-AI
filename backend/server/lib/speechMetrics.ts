/**
 * Speech metrics computed from an answer's text only.
 *
 * HONESTY: MockMate has no audio recording and no camera, so there is no
 * real pace-in-words-per-minute, no real pause detection and no real
 * on-camera analysis. Everything here is computed from the answer text the
 * candidate actually typed or dictated:
 * - word count, sentence count, average words per sentence (counted);
 * - estimated speaking duration at 130 words/minute, labelled an estimate;
 * - filler words and hedging words counted per 100 words (word lists are
 *   the only data here — they are the metric's definition, not content);
 * - pause markers: literal "..." / "—" / "--" occurrences in the text,
 *   labelled as text markers, never presented as audio pauses;
 * - STAR coverage: whether the answer contains wording for Situation,
 *   Task, Action and Result, each checked against a small keyword set.
 * Nothing here invents a score the text does not support.
 */

/** Words per minute used ONLY for the labelled duration estimate. */
export const ESTIMATED_WPM = 130;

const FILLER_WORDS = new Set([
  "um", "uh", "hmm", "like", "basically", "actually", "literally",
]);

/** Multi-word fillers counted as phrases, never as single words. */
const FILLER_PHRASES = ["you know", "sort of", "kind of"];

const HEDGING_WORDS = new Set([
  "maybe", "perhaps", "possibly", "probably", "somewhat", "slightly",
  "roughly", "guess",
]);

const STAR_KEYWORDS: Record<"situation" | "task" | "action" | "result", string[]> = {
  situation: ["when", "while", "situation", "context", "project", "team", "company", "role"],
  task: ["task", "responsible", "needed", "goal", "objective", "assigned", "required"],
  action: ["i", "implemented", "built", "designed", "led", "created", "fixed", "decided", "wrote", "worked"],
  result: ["result", "outcome", "improved", "reduced", "increased", "achieved", "delivered", "saved", "grew"],
};

export interface StarCoverage {
  situation: boolean;
  task: boolean;
  action: boolean;
  result: boolean;
  /** 0–4 components present. */
  score: number;
  missing: Array<"situation" | "task" | "action" | "result">;
}

export interface SpeechMetrics {
  wordCount: number;
  sentenceCount: number;
  avgWordsPerSentence: number;
  /** Seconds, estimated at ESTIMATED_WPM — labelled an estimate everywhere shown. */
  estimatedDurationSeconds: number;
  fillerCount: number;
  fillerPer100Words: number;
  hedgingCount: number;
  /** Literal "..." / "—" / "--" markers in the text — NOT audio pauses. */
  pauseMarkers: number;
  star: StarCoverage;
}

function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[“”"']/g, "")
    .split(/[^a-z]+/)
    .filter(Boolean);
}

function sentencesOf(text: string): number {
  const parts = text.split(/[.!?]+/).map((s) => s.trim()).filter(Boolean);
  return parts.length;
}

export function analyzeStar(text: string): StarCoverage {
  const words = new Set(wordsOf(text));
  const present = (Object.keys(STAR_KEYWORDS) as Array<keyof typeof STAR_KEYWORDS>).map(
    (key) => STAR_KEYWORDS[key].some((kw) => words.has(kw))
  );
  const keys: Array<"situation" | "task" | "action" | "result"> = [
    "situation", "task", "action", "result",
  ];
  const coverage: StarCoverage = {
    situation: present[0],
    task: present[1],
    action: present[2],
    result: present[3],
    score: present.filter(Boolean).length,
    missing: keys.filter((_, i) => !present[i]),
  };
  return coverage;
}

/** Pure text analysis — no DB, no network, no audio. */
export function computeSpeechMetrics(answerText: string): SpeechMetrics {
  const text = answerText ?? "";
  const words = wordsOf(text);
  const wordCount = words.length;
  const sentenceCount = sentencesOf(text);
  const fillerCount =
    words.filter((w) => FILLER_WORDS.has(w)).length +
    FILLER_PHRASES.reduce(
      (n, phrase) =>
        n + (text.toLowerCase().split(phrase).length - 1),
      0
    );
  const hedgingCount = words.filter((w) => HEDGING_WORDS.has(w)).length;
  const pauseMarkers =
    (text.match(/\.\.\.|—|--/g) ?? []).length;
  return {
    wordCount,
    sentenceCount,
    avgWordsPerSentence:
      sentenceCount === 0 ? 0 : Math.round((wordCount / sentenceCount) * 10) / 10,
    estimatedDurationSeconds:
      Math.round((wordCount / ESTIMATED_WPM) * 60 * 10) / 10,
    fillerCount,
    fillerPer100Words:
      wordCount === 0 ? 0 : Math.round((fillerCount / wordCount) * 1000) / 10,
    hedgingCount,
    pauseMarkers,
    star: analyzeStar(text),
  };
}

/** Overall score label derived from a real mean — never a hiring prediction. */
export function overallLabel(mean: number | null): string {
  if (mean === null) return "No answers yet";
  if (mean < 2) return "Keep practicing";
  if (mean < 3.5) return "Developing";
  if (mean < 4.5) return "Strong";
  return "Outstanding";
}
