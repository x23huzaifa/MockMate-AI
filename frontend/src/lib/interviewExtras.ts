/**
 * Small pure helpers added on 29 Nov 2026 (QA fixes), kept in their own
 * file so LiveInterview.tsx stays readable:
 * - interview mode picker (voice only / text only / voice + text);
 * - resume after a page refresh (session id kept in sessionStorage);
 * - replacing a reply that the server swapped (Hindi-script guard);
 * - measured speaking time for words per minute;
 * - labels for the speaking numbers on the end screen.
 */
import type { ChatLine } from "./liveInterview";

// ---- interview mode -----------------------------------------------------

/**
 * "voice" = talk only (no type box), "text" = type only (no mic, no
 * spoken replies), "both" = talk and type (the old behaviour).
 */
export type InterviewMode = "voice" | "text" | "both";

export const INTERVIEW_MODES: Array<{ id: InterviewMode; label: string; hint: string }> = [
  { id: "voice", label: "Voice only", hint: "Talk to Sara, like a phone call" },
  { id: "text", label: "Text only", hint: "Type your answers, no microphone" },
  { id: "both", label: "Voice + text", hint: "Talk, and type when you want" },
];

export const MODE_STORAGE_KEY = "mm-interview-mode";

/** Read a saved mode; anything unknown means "both" (the old default). */
export function parseInterviewMode(raw: string | null | undefined): InterviewMode {
  return raw === "voice" || raw === "text" || raw === "both" ? raw : "both";
}

/** Does this mode use the microphone and spoken replies? */
export function usesVoice(mode: InterviewMode): boolean {
  return mode !== "text";
}

/** Does this mode show the type box? */
export function showsTypeBox(mode: InterviewMode): boolean {
  return mode !== "voice";
}

// ---- coach mode / real interview --------------------------------------

/**
 * "coach" = Sara coaches after each answer in easy words (default);
 * "job"   = "Practise for a specific job": coaching like "coach",
 *           focused on one specific job from its job description + CV
 *           (2026-12-25);
 * "real"  = real interview, no hints, English check on the results;
 * "teach" = "English Spoken and Communication": a friendly chat that
 *           improves spoken English, with corrections as you talk;
 * "friend" = old "Friendly Talk" sessions only (removed as a separate
 *           mode 2026-12-21; friendly talk lives inside English mode).
 */
export type CoachMode = "coach" | "job" | "real" | "teach" | "friend";

export const COACH_MODES: Array<{ id: CoachMode; label: string; short: string; hint: string }> = [
  { id: "coach", label: "Coach mode", short: "Coach mode", hint: "Sara coaches you after each answer, in easy words" },
  {
    id: "job",
    label: "Practise for a specific job",
    short: "Practise for a specific job",
    hint: "Sara coaches you for one specific job, from its job description and your CV",
  },
  {
    id: "real",
    label: "Real interview + English check",
    short: "Real interview",
    hint: "No hints during the call — your English mistakes are listed on the results",
  },
  {
    id: "teach",
    label: "English Spoken and Communication",
    short: "English Spoken",
    hint: "A friendly chat with Sara — she corrects your sentences and words as you talk",
  },
];

export const COACH_STORAGE_KEY = "mm-coach-mode";

/**
 * Anything unknown means coach mode (the default). Old "friend" links
 * and saved choices land in English Spoken, where friendly talk lives.
 */
export function parseCoachMode(raw: string | null | undefined): CoachMode {
  if (raw === "friend") return "teach";
  return raw === "job" || raw === "real" || raw === "teach" ? raw : "coach";
}

/** Display label for a saved session mode (old friend sessions included). */
export function coachModeLabel(mode: string | null | undefined): string {
  if (mode === "coach") return "Coaching Mode";
  if (mode === "job") return "Practise for a specific job";
  if (mode === "real") return "Real Interview";
  if (mode === "teach") return "English Spoken and Communication";
  if (mode === "friend") return "Friendly Talk";
  return "";
}

/** Label for an English-check item type. */
export const ENGLISH_KIND_TEXT: Record<string, string> = {
  tense: "Verb / tense",
  word: "Word choice",
  sentence: "Sentence",
  filler: "Filler words",
};

// ---- resume after refresh -----------------------------------------------

export const SESSION_STORAGE_KEY = "mm-live-session";

export interface SavedSession {
  sessionId: number;
  cvId: number;
  mode: InterviewMode;
}

/** Parse what we stored in sessionStorage; null when missing or broken. */
export function parseSavedSession(raw: string | null | undefined): SavedSession | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    const sessionId = Number(o.sessionId);
    const cvId = Number(o.cvId);
    if (!Number.isInteger(sessionId) || sessionId <= 0 || !Number.isInteger(cvId) || cvId <= 0) return null;
    return { sessionId, cvId, mode: parseInterviewMode(typeof o.mode === "string" ? o.mode : null) };
  } catch {
    return null;
  }
}

/** Saved turns → chat lines on screen. */
export function chatFromTurns(turns: ReadonlyArray<{ role: "interviewer" | "candidate"; content: string }>): ChatLine[] {
  return turns
    .filter((t) => t.content.trim())
    .map((t) => ({ who: t.role === "interviewer" ? "sara" : "you", text: t.content.trim() }));
}

// ---- Hindi-script guard -------------------------------------------------

/** Replace the text of Sara's newest line (the server swapped the reply). */
export function replaceLastSara(lines: readonly ChatLine[], text: string): ChatLine[] {
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].who === "sara") {
      return [...lines.slice(0, i), { who: "sara", text }, ...lines.slice(i + 1)];
    }
    if (lines[i].who === "you") break; // no Sara line for this turn yet
  }
  return [...lines, { who: "sara", text }];
}

// ---- measured speaking time (simple voice mode) ------------------------

export interface SpokenTiming {
  spokenWords: number;
  spokenSeconds: number;
}

/** Add one spoken answer: first heard → last heard, in milliseconds. */
export function addSpokenAnswer(
  total: SpokenTiming,
  text: string,
  firstHeardAt: number | null,
  lastHeardAt: number | null
): SpokenTiming {
  const words = (text.trim().match(/\S+/g) ?? []).length;
  if (!words || firstHeardAt === null || lastHeardAt === null || lastHeardAt < firstHeardAt) return total;
  // A one-word answer has no real duration; count at least 1 s.
  const secs = Math.max(1, (lastHeardAt - firstHeardAt) / 1000);
  return { spokenWords: total.spokenWords + words, spokenSeconds: Math.round((total.spokenSeconds + secs) * 10) / 10 };
}

// ---- end screen: speaking numbers --------------------------------------

export interface SpeechNumbers {
  answerCount: number;
  wordCount: number;
  fillerCount: number;
  fillerPer100Words: number;
  avgWordsPerAnswer?: number;
  hedgingCount?: number;
  starFull?: number;
  starChecked?: number;
  wordsPerMinute?: number | null;
}

/** Rows for the "How you spoke" panel. Honest labels; nothing invented. */
export function speechRows(s: SpeechNumbers | null | undefined): Array<{ label: string; value: string; note?: string }> {
  if (!s || s.answerCount === 0) return [];
  const rows: Array<{ label: string; value: string; note?: string }> = [
    { label: "Answers", value: String(s.answerCount) },
    { label: "Words per answer", value: String(s.avgWordsPerAnswer ?? Math.round(s.wordCount / Math.max(1, s.answerCount))) },
    { label: "Filler words", value: `${s.fillerCount}`, note: `${s.fillerPer100Words} per 100 words (um, uh, like, basically…)` },
  ];
  if (typeof s.hedgingCount === "number") rows.push({ label: "Unsure words", value: String(s.hedgingCount), note: "maybe, probably, I guess…" });
  if (typeof s.starChecked === "number" && s.starChecked > 0) {
    rows.push({ label: "Full STAR stories", value: `${s.starFull ?? 0} of ${s.starChecked}`, note: "Situation, Task, Action, Result" });
  }
  rows.push(
    typeof s.wordsPerMinute === "number"
      ? { label: "Speaking pace", value: `${s.wordsPerMinute} words/min`, note: "measured while you spoke (about 120–160 is easy to follow)" }
      : { label: "Speaking pace", value: "not measured", note: "only measured in simple voice mode" }
  );
  return rows;
}

// ---- job role picker (2026-11-29) ----------------------------------------

/** Common roles offered when the CV gives no hint. */
export const COMMON_ROLES = [
  "Frontend Developer",
  "Backend Developer",
  "Full-Stack Developer",
  "Software Engineer",
  "Mobile App Developer",
  "Data Analyst",
  "QA / Test Engineer",
  "UI/UX Designer",
];

export const ROLE_STORAGE_KEY = "mm-target-role";
export const ROLE_MAX_LENGTH = 80;

/**
 * Role suggestions: the CV headline first (e.g. "Junior Full-Stack
 * Developer"), then roles that fit his skills, then common roles.
 * No duplicates (case-insensitive), at most `limit`.
 */
export function roleSuggestions(headline: string | null | undefined, skills: readonly string[], limit = 8): string[] {
  const has = (re: RegExp) => skills.some((s) => re.test(s));
  const fromSkills: string[] = [];
  if (has(/react|vue|angular|html|css|tailwind/i)) fromSkills.push("Frontend Developer");
  if (has(/node|express|django|flask|fastapi|spring|sql|mysql|postgres/i)) fromSkills.push("Backend Developer");
  if (has(/react/i) && has(/node|express|sql/i)) fromSkills.push("Full-Stack Developer");
  if (has(/flutter|kotlin|android|swift|react native/i)) fromSkills.push("Mobile App Developer");
  if (has(/python|pandas|excel|power bi|tableau|statistics/i)) fromSkills.push("Data Analyst");
  const out: string[] = [];
  for (const r of [headline?.trim() ?? "", ...fromSkills, ...COMMON_ROLES]) {
    if (r && r.length <= ROLE_MAX_LENGTH && !out.some((o) => o.toLowerCase() === r.toLowerCase())) out.push(r);
    if (out.length >= limit) break;
  }
  return out;
}

// ---- Coaching / Real Interview setup forms (2026-12-21) -----------------

/** Position/level dropdown on both setup forms (required). */
export const POSITION_LEVELS = [
  { id: "internship", label: "Internship" },
  { id: "junior", label: "Junior" },
  { id: "mid-level", label: "Mid-level / Experienced" },
  { id: "hr", label: "HR" },
  { id: "manager", label: "Manager" },
] as const;
export type PositionLevel = (typeof POSITION_LEVELS)[number]["id"];

export function positionLevelLabel(id: string | null | undefined): string {
  return (
    POSITION_LEVELS.find((l) => l.id === id)?.label ??
    ENGLISH_LEVELS.find((l) => l.id === id)?.label ??
    ""
  );
}

/** English Spoken level choice on the confirmation page (no form). */
export const ENGLISH_LEVELS = [
  { id: "beginner", label: "Beginner" },
  { id: "intermediate", label: "Intermediate" },
  { id: "advanced", label: "Advanced" },
] as const;
export type EnglishLevel = (typeof ENGLISH_LEVELS)[number]["id"];

/** English Spoken topic choice on the confirmation page. */
export const ENGLISH_TOPICS = [
  { id: "daily-life", label: "Daily life" },
  { id: "interview-english", label: "Interview English" },
  { id: "office-communication", label: "Office communication" },
] as const;
export type EnglishTopic = (typeof ENGLISH_TOPICS)[number]["id"];

export function englishTopicLabel(id: string | null | undefined): string {
  return ENGLISH_TOPICS.find((x) => x.id === id)?.label ?? "";
}

/** Session language on both setup forms (required). */
export const SESSION_LANGUAGES = [
  { id: "english", label: "English" },
  { id: "urdu", label: "Urdu" },
  { id: "mix", label: "English + Roman Urdu mix" },
] as const;
export type SessionLanguage = (typeof SESSION_LANGUAGES)[number]["id"];

export function sessionLanguageLabel(id: string | null | undefined): string {
  if (id === "roman-urdu") return "Urdu";
  return SESSION_LANGUAGES.find((l) => l.id === id)?.label ?? "";
}

/**
 * The filled setup form, handed from /interview-setup (after the
 * confirmation card) to the Live Interview page through sessionStorage
 * so the job description never sits in the URL. The server saves it
 * with the session (migration 0024) when the session starts.
 */
export interface ModeSetup {
  mode: "coach" | "job" | "real" | "teach";
  cvId: number;
  cvName: string;
  targetJob: string;
  positionLevel: PositionLevel;
  language: SessionLanguage;
  /** English Spoken only: chosen level + topic (confirmation page). */
  englishLevel?: EnglishLevel;
  englishTopic?: EnglishTopic;
  skills: string[];
  currentJobTitle: string;
  company: string;
  jobDescription: string;
  focus: string;
}

export const MODE_SETUP_STORAGE_KEY = "mm-mode-setup";

/** Parse a stored setup form; null when missing or broken. */
export function parseModeSetup(raw: string | null | undefined): ModeSetup | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    const cvId = Number(o.cvId);
    if (
      (o.mode !== "coach" && o.mode !== "job" && o.mode !== "real" && o.mode !== "teach") ||
      !Number.isInteger(cvId) ||
      cvId <= 0
    )
      return null;
    if (o.mode === "teach") {
      if (!ENGLISH_LEVELS.some((l) => l.id === o.englishLevel)) return null;
      if (!ENGLISH_TOPICS.some((x) => x.id === o.englishTopic)) return null;
    } else {
      if (!POSITION_LEVELS.some((l) => l.id === o.positionLevel)) return null;
      if (!SESSION_LANGUAGES.some((l) => l.id === o.language)) return null;
    }
    const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
    return {
      mode: o.mode,
      cvId,
      cvName: str(o.cvName, 255),
      targetJob: str(o.targetJob, 255),
      positionLevel: o.positionLevel as PositionLevel,
      language: o.language as SessionLanguage,
      skills: Array.isArray(o.skills)
        ? o.skills.filter((s): s is string => typeof s === "string").slice(0, 30)
        : [],
      currentJobTitle: str(o.currentJobTitle, 255),
      company: str(o.company, 255),
      jobDescription: str(o.jobDescription, 5000),
      focus: str(o.focus, 120),
      ...(o.mode === "teach"
        ? {
            englishLevel: o.englishLevel as EnglishLevel,
            englishTopic: o.englishTopic as EnglishTopic,
          }
        : {}),
    };
  } catch {
    return null;
  }
}
