/**
 * Conversational interviewer — Task 09 (FREE version).
 *
 * The interviewer talks like a person, but every word it says is honest
 * about where it came from:
 *
 * - The reply is DERIVED from the rubric/evaluation that the turn already
 *   produced (one Gemini call per turn, in server/ai/evaluationService.ts).
 *   No second LLM call is made, so this adds no Gemini cost, no extra
 *   latency, and no new quota pressure.
 * - `provider` says which engine actually evaluated the answer. A
 *   "gemini" reply is built from a genuine Gemini rubric; a "template"
 *   reply is built from the built-in heuristic evaluation and is labelled
 *   as such by the client. The reply NEVER quotes a score — in
 *   particular it never mentions a semantic score (Task 08, N-1: the
 *   template engine has no semantic score at all, and quoting the
 *   heuristic 1–5 overall score as an AI judgment would be dishonest).
 * - The greeting is deterministic text (name + role + readiness check),
 *   spoken aloud by the client. It is not presented as a live LLM
 *   generation — the provider tag on it is the engine that will run the
 *   interview (the question provider).
 *
 * What this is NOT: Gemini Live / real-time voice-to-voice. Live is
 * "Free of charge" on the free tier per Google's pricing page (verified
 * 2026-11-19, see voice-research.md §0) — it does NOT need a billed
 * session — but this project does not use it yet: no Live client code
 * exists, and a free-tier pilot on the real project key is required
 * before any Live build. The free loop here is: Gemini text reply →
 * browser speech synthesis reads it aloud → browser speech recognition
 * transcribes the candidate → the next turn runs. See task09-report.md.
 *
 * Task 09 — CONFIDENT tone: every interviewer line (greeting, replies,
 * follow-ups, closing) is confident, warm, and professional — assured,
 * no filler words, no hesitation — and encourages the candidate to
 * speak confidently. Voice delivery is steady (rate 1.0, pitch 1.0,
 * volume 1.0) in client/src/lib/voice.ts.
 */

export type ConversationProvider = "gemini" | "template";

export interface InterviewerReply {
  /** Short conversational reply, 1–2 sentences. Never contains a score. */
  text: string;
  /** Engine that evaluated the answer this reply is built from. */
  provider: ConversationProvider;
  /** True only when a real Gemini rubric backs this reply. */
  isAiGenerated: boolean;
}

export interface Greeting {
  /** Greeting + role + readiness check, spoken before the first question. */
  text: string;
  /** Engine that will run the interview (the question provider). */
  provider: ConversationProvider;
}

/** First sentence of a text, capped — keeps replies short and natural. */
function firstSentence(text: string, maxChars = 160): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const match = clean.match(/^[^.!?]+[.!?]/);
  const sentence = (match ? match[0] : clean).trim();
  return sentence.length > maxChars
    ? `${sentence.slice(0, maxChars - 1).trimEnd()}…`
    : sentence;
}

function stripTrailingPunctuation(text: string): string {
  return text.replace(/[.!?]+$/, "");
}

/**
 * Greeting spoken (and shown) before the first question of a new
 * interview. Always ends with a readiness check — the interviewer waits
 * for the candidate's reply before the first real question.
 *
 * Task 09 — CONFIDENT tone: warm, professional, assured. No filler
 * words ("um", "uh", "maybe", "just", "sort of") in any interviewer
 * line, and the greeting encourages the candidate to speak confidently.
 */
export function buildGreeting(opts: {
  candidateName?: string;
  jobRole?: string;
  provider?: ConversationProvider;
}): Greeting {
  const name = (opts.candidateName ?? "").trim();
  const role = (opts.jobRole ?? "").trim();
  const who = name ? `Hi ${name}, I'm MockMate` : "Hi there, I'm MockMate";
  const what = role
    ? `your interviewer today — we're practising for ${role}`
    : "your interviewer today";
  return {
    text:
      `${who}, ${what}. I'll ask the questions, you answer in your own ` +
      `words. Speak confidently — take your time, give examples, and show ` +
      `what you know. Are you ready to begin?`,
    provider: opts.provider ?? "template",
  };
}

/** Closing line when the interview is complete. */
export function buildClosing(opts: { candidateName?: string }): string {
  const name = (opts.candidateName ?? "").trim();
  return name
    ? `Thank you, ${name} — that's the end of our interview. You spoke with confidence — now check your report and see what to practise next.`
    : "Thank you — that's the end of our interview. You spoke with confidence — now check your report and see what to practise next.";
}

export interface ReplyInput {
  /** True only when a real Gemini rubric backs this turn. */
  isAiGenerated: boolean;
  /** Heuristic 1–5 overall score (both engines) — used ONLY for tone, never quoted. */
  overallScore: number | null;
  /** Gemini rubric fields (null on template turns). */
  rubric?: {
    communicationFeedback?: string | null;
    improvementSuggestions?: string | null;
    missingConcepts?: string[];
    suggestedAnswer?: string | null;
  } | null;
  /** Template evaluation text (feedback / improvements), template turns only. */
  feedbackText?: string | null;
  improvements?: string[];
  /** True when the session just completed (reply becomes the closing line). */
  completed?: boolean;
  /** True when an adaptive Gemini follow-up question comes next. */
  adaptiveFollowUp?: boolean;
  /** Candidate name, used only in the closing line. */
  candidateName?: string;
}

/**
 * Build the interviewer's spoken reply to one submitted answer.
 *
 * Tone follows the overall score band (strong / good / early-days) but
 * the reply never prints a number. The specific hook comes from the
 * evaluation itself: a missing concept, or the first improvement
 * suggestion — so the reply is about THIS answer, not a canned line.
 */
export function buildInterviewerReply(input: ReplyInput): InterviewerReply {
  const provider: ConversationProvider = input.isAiGenerated
    ? "gemini"
    : "template";
  if (input.completed) {
    return {
      text: buildClosing({ candidateName: input.candidateName }),
      provider,
      isAiGenerated: input.isAiGenerated,
    };
  }

  const score = input.overallScore;
  // Task 09 — CONFIDENT tone: assured, warm, professional. Never
  // hesitant, never robotic, no filler words. The reply encourages the
  // candidate to speak confidently, especially after a weaker answer.
  const opener =
    score !== null && score >= 4
      ? "That's a confident, clear answer — well done."
      : score !== null && score >= 3
        ? "Good — that's a solid answer."
        : "Thank you — good effort. Speak with confidence: you know more than you think, so back it up with an example.";

  let hook = "";
  const missing = input.rubric?.missingConcepts?.filter(Boolean) ?? [];
  if (missing.length > 0) {
    hook = `One thing that will make it stronger is ${stripTrailingPunctuation(missing[0])}.`;
  } else if (input.rubric?.improvementSuggestions) {
    const tip = firstSentence(input.rubric.improvementSuggestions);
    if (tip) hook = `To make it stronger: ${stripTrailingPunctuation(tip)}.`;
  } else if ((input.improvements ?? []).length > 0) {
    const improvements = input.improvements ?? [];
    const tip = firstSentence(improvements[0]);
    if (tip) hook = `To make it stronger: ${stripTrailingPunctuation(tip)}.`;
  } else if (input.feedbackText) {
    const tip = firstSentence(input.feedbackText);
    if (tip) hook = `${stripTrailingPunctuation(tip)}.`;
  }

  const closer = input.adaptiveFollowUp
    ? "Good — let's dig a little deeper on that."
    : "Let's keep going — next question.";

  const text = [opener, hook, closer].filter(Boolean).join(" ");
  return { text, provider, isAiGenerated: input.isAiGenerated };
}
