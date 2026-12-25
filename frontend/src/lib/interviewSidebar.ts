/**
 * Helpers for the right-hand cards next to the interview (2026-11-29):
 * the live tip, the "Your CV skills" checklist, the quick phrases and the
 * question count. Pure functions so they are easy to test.
 */
import type { ChatLine } from "./liveInterview";
import type { CoachMode } from "./interviewExtras";

/** Lines he can tap to put into the chat box. */
export const QUICK_PHRASES = [
  "Can you repeat the question?",
  "Let me think for a moment.",
  "Could you explain that in simpler words?",
  "Can I give an example from my project?",
  "Sorry, I didn't understand. Can you ask it another way?",
  "Thank you. Can I ask you a question?",
];

/** Words in Sara's reply that mean "here is a better line / a tip". */
const TIP_SIGNS = /(try saying|you could say|better line|better:|small tip|tip:|instead of|say it like|a stronger answer)/i;

/**
 * Sara's newest tip, taken from her own words (never made up). Real
 * interview mode has no live tips — they come after the interview.
 * Specific-job mode is coaching, so its live tips show like Coaching.
 */
export function latestTip(chat: readonly ChatLine[], mode: CoachMode): string | null {
  if (mode === "real") return null;
  for (let i = chat.length - 1; i >= 0; i--) {
    const line = chat[i];
    if (line.who !== "sara") continue;
    // Split after . ! ? — also when a closing quote follows ('…JWT." Next').
    const sentences = line.text.split(/(?<=[.!?؟]["”']?)\s+/);
    const tip = sentences.filter((s) => TIP_SIGNS.test(s)).join(" ").trim();
    if (tip) return tip;
  }
  return null;
}

/** Text shown in the tip card when there is no tip yet. */
export function tipPlaceholder(mode: CoachMode): string {
  if (mode === "real")
    return "Tips after the interview — Sara gives no hints during this interview.";
  if (mode === "job")
    return "Sara's coaching tips for this job will show here after your answers.";
  if (mode === "friend") return "Sara's English tips from your chat will show here.";
  if (mode === "teach") return "Sara's model lines for each lesson will show here.";
  return "Sara's tips and better lines will show here after your answers.";
}

/** Escape a skill for use inside a regular expression. */
function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Which CV skills he has talked about so far (in his own lines only).
 * "REST APIs" also counts when he says "REST API". Case-insensitive.
 */
export function skillsTalkedAbout(cvSkills: readonly string[], chat: readonly ChatLine[]): Set<string> {
  const said = chat
    .filter((l) => l.who === "you")
    .map((l) => l.text)
    .join(" ");
  const out = new Set<string>();
  for (const skill of cvSkills) {
    const base = skill.trim().replace(/s$/i, "");
    if (base.length < 1) continue;
    const re = new RegExp(`(^|[^a-z0-9+#])${escapeRe(base)}s?($|[^a-z0-9+#])`, "i");
    if (re.test(said)) out.add(skill);
  }
  return out;
}

/** How many questions Sara has asked (her lines with a question mark). */
export function questionCount(chat: readonly ChatLine[]): number {
  return chat.filter((l) => l.who === "sara" && /[?؟]/.test(l.text)).length;
}

/** Put a quick phrase into the box (after what he already typed). */
export function insertPhrase(current: string, phrase: string): string {
  const t = current.trimEnd();
  return t ? `${t} ${phrase}` : phrase;
}

/**
 * Skills shown in the sidebar (2026-12-21): exactly the skills the user
 * filled in the setup form PLUS every skill extracted from their CV,
 * de-duplicated case-insensitively (form spelling wins, form order
 * first). Real data only — nothing is invented.
 */
export function mergeSkills(
  formSkills: readonly string[],
  cvSkills: readonly string[]
): Array<{ skill: string; source: "form" | "cv" }> {
  const seen = new Set<string>();
  const out: Array<{ skill: string; source: "form" | "cv" }> = [];
  const add = (raw: string, source: "form" | "cv") => {
    const skill = raw.trim();
    if (!skill) return;
    const key = skill.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ skill, source });
  };
  for (const s of formSkills) add(s, "form");
  for (const s of cvSkills) add(s, "cv");
  return out;
}

/** Sara's latest question line, or null before she has asked anything. */
export function currentQuestion(chat: readonly ChatLine[]): string | null {
  for (let i = chat.length - 1; i >= 0; i--) {
    if (chat[i].who === "sara" && chat[i].text.trim()) return chat[i].text.trim();
  }
  return null;
}

/**
 * What this mode is, in one plain line — shown in the Tips card at the
 * BOTTOM of the sidebar (2026-12-21), not on top: the confirmation page
 * already explained the mode before the session started.
 */
export function modeDescription(mode: CoachMode): string {
  if (mode === "job")
    return "Practise for a specific job: Sara coaches you for the job description you pasted and your CV — she corrects, appreciates and motivates you after each answer.";
  if (mode === "real")
    return "Real Interview: Sara interviews you like a real panel — no hints during the call, full feedback at the end.";
  if (mode === "teach")
    return "English Spoken and Communication: a friendly talk with Sara — she corrects your sentences and words as you speak.";
  if (mode === "friend")
    return "Friendly Talk: a relaxed chat with Sara, with English tips along the way.";
  return "Coaching Mode: Sara teaches first, then practises with you and gives feedback after each answer.";
}
