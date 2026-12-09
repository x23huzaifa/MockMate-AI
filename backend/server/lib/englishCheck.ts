/**
 * "English check" for the Real interview mode (2026-11-29).
 *
 * After a real interview the results screen lists mistakes from HIS OWN
 * English answers: wrong verb/tense, wrong or weak words, weak sentences.
 * Each item = what he said → a correct line → a short, easy reason.
 *
 * Two sources:
 * - Gemini: inside the SAME end-of-interview call as the skill gap (so
 *   the 20 s finish budget still holds). Its items are only kept when
 *   the "said" text really appears in one of his answers — a mistake he
 *   never made is dropped.
 * - Template (no Gemini, or Gemini failed): a few simple rules only
 *   (common tense, article and word mistakes, filler words). It finds
 *   much less than Gemini and the screen says so.
 *
 * Urdu / Roman Urdu answers are not grammar-checked (counted as skipped).
 */
import { detectTurnLanguage } from "./liveInterview.js";

export type EnglishIssueKind = "tense" | "word" | "sentence" | "filler";

export interface EnglishCheckItem {
  kind: EnglishIssueKind;
  /** His exact words (a piece of one of his answers). */
  said: string;
  better: string;
  why: string;
}

export interface EnglishCheckResult {
  items: EnglishCheckItem[];
  source: "gemini" | "template";
  /** English answers that were checked. */
  checkedAnswers: number;
  /** Urdu / Roman Urdu answers left out of the check. */
  skippedUrdu: number;
}

export const ENGLISH_CHECK_MAX_ITEMS = 10;

interface Turn {
  role: "interviewer" | "candidate";
  content: string;
}

/** His answers split into English (checked) and Urdu (skipped). */
export function englishAnswers(turns: Turn[]): { english: string[]; skippedUrdu: number } {
  const english: string[] = [];
  let skippedUrdu = 0;
  for (const t of turns) {
    if (t.role !== "candidate" || !t.content.trim()) continue;
    if (detectTurnLanguage(t.content) === "en") english.push(t.content.trim());
    else skippedUrdu++;
  }
  return { english, skippedUrdu };
}

// ---- template rules ----------------------------------------------------

/** Past tense → base verb ("didn't went" → "didn't go"). */
const BASE: Record<string, string> = {
  went: "go", did: "do", made: "make", saw: "see", came: "come", took: "take",
  wrote: "write", built: "build", got: "get", gave: "give", learnt: "learn",
  learned: "learn", worked: "work", completed: "complete", used: "use",
};
/** Past tense → past participle ("have did" → "have done"). */
const PARTICIPLE: Record<string, string> = {
  did: "done", went: "gone", saw: "seen", came: "come", took: "taken",
  wrote: "written", gave: "given", ate: "eaten", began: "begun", knew: "known",
};

interface Rule {
  kind: EnglishIssueKind;
  re: RegExp;
  fix: (m: RegExpExecArray) => string;
  why: string;
}

/** Present → past, for "Yesterday I go" → "Yesterday I went". */
const PAST: Record<string, string> = {
  go: "went", come: "came", make: "made", build: "built", do: "did", see: "saw", take: "took",
  write: "wrote", get: "got", give: "gave", buy: "bought", meet: "met", eat: "ate", study: "studied",
  work: "worked", learn: "learned", visit: "visited", start: "started", finish: "finished",
};
/** Wrong past forms learners often say → the right one. */
const IRREGULAR: Record<string, string> = {
  builded: "built", buyed: "bought", goed: "went", teached: "taught", catched: "caught",
  thinked: "thought", writed: "wrote", bringed: "brought", eated: "ate", maked: "made",
  taked: "took", gived: "gave", runned: "ran", comed: "came", knowed: "knew", seed: "saw",
};

const RULES: Rule[] = [
  {
    kind: "tense",
    re: new RegExp(`\\b(?:${Object.keys(IRREGULAR).join("|")})\\b`, "i"),
    fix: (m) => IRREGULAR[m[0].toLowerCase()],
    why: "This verb has a special past form (build → built, buy → bought).",
  },
  {
    kind: "tense",
    re: new RegExp(`\\b(yesterday|last (?:week|month|year|night|semester)),?\\s+(I|we|they|he|she)\\s+(${Object.keys(PAST).join("|")})\\b`, "i"),
    fix: (m) => m[0].replace(/\w+$/, PAST[m[3].toLowerCase()]),
    why: "For the past (yesterday, last week), use the past verb: went, made, built.",
  },
  {
    kind: "tense",
    re: /\b(didn't|did not|doesn't|does not|don't|do not)\s+(went|did|made|saw|came|took|wrote|built|got|gave|learnt|learned|worked|completed|used)\b/i,
    fix: (m) => `${m[1]} ${BASE[m[2].toLowerCase()]}`,
    why: "After \"didn't\" / \"don't\", use the simple verb (go, make, build).",
  },
  {
    kind: "tense",
    re: /\b(have|has|had)\s+(did|went|saw|came|took|wrote|gave|ate|began|knew)\b/i,
    fix: (m) => `${m[1]} ${PARTICIPLE[m[2].toLowerCase()]}`,
    why: "After \"have\" / \"has\", use the third form (done, gone, written).",
  },
  {
    kind: "tense",
    re: /\b(he|she|it)\s+(don't|do not)\b/i,
    fix: (m) => `${m[1]} doesn't`,
    why: "With he / she / it, say \"doesn't\", not \"don't\".",
  },
  {
    kind: "word",
    re: /\b(I am|I'm)\s+agree\b/i,
    fix: () => "I agree",
    why: "\"Agree\" is a verb: say \"I agree\", not \"I am agree\".",
  },
  {
    kind: "word",
    re: /\bmore\s+(better|easier|faster|bigger|smaller|stronger)\b/i,
    fix: (m) => m[1],
    why: "\"Better\" / \"easier\" already means \"more\" — drop \"more\".",
  },
  {
    kind: "word",
    // "a" before a vowel sound. Skips "a one…", "a use…", "a uni…" (they start with a "y"/"w" sound).
    re: /\b(a)\s+((?!one|once|use|user|uni|euro)[aeio][a-z]+)\b/i,
    fix: (m) => `${m[1] === "A" ? "An" : "an"} ${m[2]}`,
    why: "Use \"an\" before a vowel sound (an app, an idea).",
  },
  {
    kind: "word",
    re: /\b(we|they)\s+(is|was)\b/i,
    fix: (m) => `${m[1]} ${m[2].toLowerCase() === "is" ? "are" : "were"}`,
    why: "With we / they, say \"are\" / \"were\", not \"is\" / \"was\".",
  },
  {
    kind: "word",
    re: /\bI\s+is\b/,
    fix: () => "I am",
    why: "With I, say \"I am\", not \"I is\".",
  },
];

const FILLERS = /\b(um+|uh+|you know|basically|like)\b/gi;

/** The sentence of `text` that contains position `at` (his exact words). */
function sentenceAt(text: string, at: number): string {
  const start = Math.max(text.lastIndexOf(".", at - 1), text.lastIndexOf("?", at - 1), text.lastIndexOf("!", at - 1)) + 1;
  const ends = [".", "?", "!"].map((c) => text.indexOf(c, at)).filter((i) => i >= 0);
  const end = ends.length ? Math.min(...ends) + 1 : text.length;
  return text.slice(start, end).trim().slice(0, 240);
}

/** Rule-based check: only what the rules can SEE in his words. */
export function templateEnglishCheck(turns: Turn[]): EnglishCheckResult {
  const { english, skippedUrdu } = englishAnswers(turns);
  const items: EnglishCheckItem[] = [];
  const seen = new Set<string>();
  for (const answer of english) {
    for (const rule of RULES) {
      const m = rule.re.exec(answer);
      if (!m) continue;
      const said = sentenceAt(answer, m.index);
      const better = said.replace(m[0], rule.fix(m));
      const key = `${said}:${m[0].toLowerCase()}`; // one item per mistake, even in the same sentence
      if (better === said || seen.has(key)) continue;
      seen.add(key);
      items.push({ kind: rule.kind, said, better, why: rule.why });
    }
    const fillers = answer.match(FILLERS) ?? [];
    if (fillers.length >= 3) {
      const at = answer.search(FILLERS);
      const said = sentenceAt(answer, at);
      // Also apply the rule fixes, so the better line is fully correct.
      const fixed = RULES.reduce((acc, r) => {
        const m = r.re.exec(acc);
        return m ? acc.replace(m[0], r.fix(m)) : acc;
      }, said);
      const better = fixed.replace(FILLERS, "").replace(/\s*,\s*,/g, ",").replace(/\s{2,}/g, " ").replace(/^[\s,]+/, "").trim();
      if (better && better !== said) {
        items.push({
          kind: "filler",
          said,
          better: better.charAt(0).toUpperCase() + better.slice(1),
          why: `You used ${fillers.length} filler words in this answer. A short pause sounds better.`,
        });
      }
    }
    if (items.length >= ENGLISH_CHECK_MAX_ITEMS) break;
  }
  return { items: items.slice(0, ENGLISH_CHECK_MAX_ITEMS), source: "template", checkedAnswers: english.length, skippedUrdu };
}

// ---- Gemini items (validated) ------------------------------------------

/** Lower-case, single spaces, straight quotes — for "did he really say it?". */
function norm(s: string): string {
  return s.toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();
}

/**
 * Keep only Gemini items whose "said" text is really in one of his
 * English answers (never an invented mistake), with a real change.
 */
export function parseGeminiEnglishCheck(raw: unknown, turns: Turn[]): EnglishCheckResult | null {
  if (!Array.isArray(raw)) return null;
  const { english, skippedUrdu } = englishAnswers(turns);
  const haystack = english.map(norm);
  const kinds: EnglishIssueKind[] = ["tense", "word", "sentence", "filler"];
  const items: EnglishCheckItem[] = [];
  for (const it of raw.slice(0, 20)) {
    const r = (it ?? {}) as Record<string, unknown>;
    const said = typeof r.said === "string" ? r.said.trim().slice(0, 240) : "";
    const better = typeof r.better === "string" ? r.better.trim().slice(0, 240) : "";
    const why = typeof r.why === "string" ? r.why.trim().slice(0, 160) : "";
    const kind = kinds.includes(r.kind as EnglishIssueKind) ? (r.kind as EnglishIssueKind) : "sentence";
    if (said.length < 3 || !better || !why) continue;
    if (norm(said) === norm(better)) continue;
    if (!haystack.some((h) => h.includes(norm(said)))) continue; // not his words → drop
    items.push({ kind, said, better, why });
    if (items.length >= ENGLISH_CHECK_MAX_ITEMS) break;
  }
  return { items, source: "gemini", checkedAnswers: english.length, skippedUrdu };
}

/**
 * One short tip from his LAST answer, for the live call in coach, teach
 * and friend modes (template fallback). Only his own words are quoted;
 * null when the rules see nothing.
 */
export function quickEnglishTip(turns: Turn[]): string | null {
  const last = [...turns].reverse().find((t) => t.role === "candidate");
  if (!last) return null;
  const item = templateEnglishCheck([last]).items.find((i) => i.kind !== "filler");
  if (!item) return null;
  // Fix every mistake the rules see in that sentence, not just the first.
  const better = RULES.reduce((acc, r) => {
    const m = r.re.exec(acc);
    return m ? acc.replace(m[0], r.fix(m)) : acc;
  }, item.said);
  return `Small tip: try saying "${better}"`;
}

