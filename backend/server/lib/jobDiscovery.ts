/**
 * Job discovery — Task 09 onboarding chat (FREE version).
 *
 * CORRECTION (user, 2026-11-07): the education / experience / interests
 * list was ONLY an example, never a limit. This chat is FREE and
 * adaptive: the AI asks whatever is useful for the job at hand — skills,
 * strengths, weaknesses, goals, preferred work type, location, salary
 * expectations, past projects, languages, anything that helps it
 * understand the user and suggest / interview for the right job. It
 * follows up on what the user says and asks what is missing. There is
 * NO fixed 3-question form anywhere in this file.
 *
 * Two engines, one interface:
 * - Gemini (when configured): chatReply() with a discovery system
 *   prompt. The model asks ONE adaptive question at a time and, when it
 *   has enough, returns job suggestions as strict JSON. The JSON is
 *   validated before use; a malformed reply falls back to plain text.
 * - Template (always available): a topic engine. It tracks which topics
 *   the user has already covered (from their own words) and asks the
 *   next most useful uncovered topic; once enough is known it suggests
 *   jobs by keyword-matching the user's own words against a small
 *   curated role map. Suggestions are labelled as suggestions from the
 *   user's own data — never as hiring predictions.
 *
 * No scores, no fake AI claims, no video/camera, no paid services.
 */
import { textHasSkill } from "./skillMatch.js";

export interface JobSuggestion {
  title: string;
  /** Why this fits, citing the user's own words. */
  reason: string;
}

export interface DiscoveryMessage {
  role: "user" | "assistant";
  content: string;
}

/** One discovery topic the chat can ask about. */
export interface DiscoveryTopic {
  id: string;
  question: string;
  /** Words in the user's own messages that show this topic is covered. */
  keywords: string[];
}

export const DISCOVERY_TOPICS: DiscoveryTopic[] = [
  {
    id: "goal",
    question:
      "What kind of job do you want to do? Tell me in your own words — a role, a field, or just the kind of work you enjoy.",
    keywords: ["want to be", "want to do", "job", "career", "work as", "become", "developer", "designer", "teacher", "accountant", "engineer", "analyst", "manager", "officer", "nurse", "bank"],
  },
  {
    id: "education",
    question: "What have you studied so far — your degree, subjects, or any courses?",
    keywords: ["bs", "bachelor", "master", "degree", "study", "studied", "university", "college", "school", "diploma", "matric", "fsc", "intermediate", "course"],
  },
  {
    id: "skills",
    question: "What skills do you already have — anything you're good at, technical or not?",
    keywords: ["skill", "know", "can do", "good at", "javascript", "python", "java", "excel", "design", "writing", "speaking", "communication", "programming", "coding"],
  },
  {
    id: "experience",
    question: "Have you worked or built anything before — a job, an internship, a project, even a personal one?",
    keywords: ["work", "worked", "job", "internship", "project", "built", "experience", "years", "freelance", "fresher", "no experience"],
  },
  {
    id: "strengths",
    question: "What are your strengths — what are you best at? And what are you working on improving?",
    keywords: ["strength", "good at", "best at", "weak", "weakness", "hard", "struggle", "improve", "patient", "organised", "organized", "creative", "fast learner"],
  },
  {
    id: "workType",
    question: "How would you like to work — in an office, from home, or either? Full-time or part-time?",
    keywords: ["remote", "office", "home", "onsite", "on-site", "hybrid", "full-time", "part-time", "full time", "part time", "shift"],
  },
  {
    id: "location",
    question: "Where are you based, and where would you like to work — your city, or anywhere?",
    keywords: ["lahore", "karachi", "islamabad", "rawalpindi", "faisalabad", "multan", "bahawalpur", "peshawar", "quetta", "city", "pakistan", "abroad", "anywhere"],
  },
  {
    id: "salary",
    question: "Do you have a salary in mind — or are you happy to start anywhere and grow?",
    keywords: ["salary", "pay", "pkr", "rupees", "rs.", "per month", "expected", "money", "earn"],
  },
  {
    id: "languages",
    question: "Which languages do you speak comfortably — English, Urdu, Punjabi, or others?",
    keywords: ["english", "urdu", "punjabi", "pashto", "sindhi", "saraiki", "fluent", "language"],
  },
  {
    id: "interests",
    question: "What do you enjoy doing — the things you'd happily spend a day on?",
    keywords: ["like", "love", "enjoy", "interest", "hobby", "passion", "reading", "sports", "music", "gaming", "travel"],
  },
  {
    id: "goals",
    question: "Where do you want to be in a year or two — what's the goal this job should move you toward?",
    keywords: ["goal", "future", "dream", "plan", "grow", "learn", "abroad", "settle", "business", "own"],
  },
];

/** Topics covered once the user has said enough (then suggest jobs). */
export const DISCOVERY_ENOUGH_TOPICS = 5;

/** A user message asking outright for suggestions ends the questioning. */
const SUGGESTION_INTENT = /\b(suggest|recommend|what (job|jobs|work)|which job|tum (kon|konsi)|job (kar|karo|chahiye|bata))\b/i;

interface RoleEntry {
  title: string;
  keywords: string[];
  blurb: string;
}

const ROLE_MAP: RoleEntry[] = [
  { title: "Frontend Developer", keywords: ["javascript", "typescript", "react", "html", "css", "frontend", "front-end", "web design", "vue", "angular", "github"], blurb: "web interfaces and user-facing pages" },
  { title: "Backend Developer", keywords: ["node", "python", "java", "backend", "back-end", "api", "database", "sql", "server", "php", "laravel", "django", "github"], blurb: "servers, APIs, and databases" },
  { title: "Software Developer", keywords: ["software", "programming", "coding", "c++", "c#", "developer", "problem solving", "github"], blurb: "building software" },
  { title: "Full-Stack Developer", keywords: ["full stack", "full-stack", "mern", "mean", "frontend and backend"], blurb: "both frontend and backend work" },
  { title: "Mobile App Developer", keywords: ["flutter", "android", "ios", "mobile", "dart", "kotlin", "swift", "app development"], blurb: "mobile apps" },
  { title: "Data Analyst", keywords: ["data", "excel", "analysis", "statistics", "power bi", "tableau", "analytics"], blurb: "working with data and reports" },
  { title: "UI/UX Designer", keywords: ["figma", "ui", "ux", "user interface", "user experience", "photoshop", "design"], blurb: "designing how products look and feel" },
  { title: "Graphic Designer", keywords: ["graphic", "illustrator", "canva", "logo", "poster"], blurb: "visual and graphic design" },
  { title: "Digital Marketer", keywords: ["marketing", "seo", "social media", "ads", "digital marketing", "content marketing"], blurb: "online marketing and growth" },
  { title: "Content Writer", keywords: ["writing", "content", "blog", "article", "english writing", "copywriting"], blurb: "writing content" },
  { title: "Accountant", keywords: ["accounting", "finance", "tally", "bookkeeping", "commerce", "audit"], blurb: "accounts and finance" },
  { title: "Teacher", keywords: ["teaching", "teacher", "tutor", "education", "lecture"], blurb: "teaching and tutoring" },
  // Task 10: "communication" was removed from this entry's keywords.
  // It is a generic soft skill (it appears on almost every CV, including
  // a programmer's), so on its own it must never select Customer Support
  // — that was one half of the reported role mismatch. This role now
  // needs a genuinely customer-facing word (customer / support / call
  // center / helpdesk).
  { title: "Customer Support Executive", keywords: ["customer", "support", "call center", "helpdesk"], blurb: "helping customers" },
  { title: "Sales Executive", keywords: ["sales", "selling", "business development", "client"], blurb: "sales and client work" },
  { title: "IT Support Specialist", keywords: ["network", "networking", "linux", "it support", "hardware", "troubleshoot"], blurb: "IT support and systems" },
];

const GENERIC_SUGGESTIONS: JobSuggestion[] = [
  { title: "Customer Support Executive", reason: "A good starting point while we learn more about you — it values clear communication." },
  { title: "Sales Executive", reason: "A good starting point while we learn more about you — it values talking to people." },
  { title: "Data Entry / Office Assistant", reason: "A good starting point while we learn more about you — office work with room to grow." },
];

function lower(text: string): string {
  return text.toLowerCase();
}

/** User's own words, joined — the only text suggestions are ever built from. */
export function profileTextFromMessages(messages: DiscoveryMessage[]): string {
  return messages
    .filter((m) => m.role === "user")
    .map((m) => m.content)
    .join(" ")
    .trim();
}

/**
 * The "why it fits" line. Fix 2026-11-29 (QA): it said "You mentioned
 * python" when python came from the CV, not from the interview. With
 * `cvText` given, words found on the CV are cited as "Your CV lists",
 * the rest as "you mentioned".
 */
export function matchReason(matched: string[], blurb: string, cvText?: string): string {
  const top = matched.slice(0, 3);
  if (cvText === undefined) return `You mentioned ${top.join(", ")} — that fits ${blurb}.`;
  const onCv = top.filter((k) => textHasSkill(cvText, k));
  const said = top.filter((k) => !onCv.includes(k));
  const parts: string[] = [];
  if (onCv.length > 0) parts.push(`Your CV lists ${onCv.join(", ")}`);
  if (said.length > 0) parts.push(`${parts.length ? "you" : "You"} mentioned ${said.join(", ")} in the interview`);
  return `${parts.join(" and ")} — that fits ${blurb}.`;
}

/**
 * Suggest up to 3 jobs by matching the user's own words against the role
 * map. Reasons cite the matched words. With too little to go on, returns
 * clearly-labelled starter ideas — never a fake "match score".
 */
export function suggestJobsFromText(
  text: string,
  limit = 3,
  opts: { cvText?: string } = {}
): JobSuggestion[] {
  const hay = lower(text);
  const scored = ROLE_MAP.map((role) => {
    // Whole words only (guide C-3, verified): "ui" used to match "build",
    // "java" matched "javascript", "data" matched "database".
    const matched = role.keywords.filter((k) => textHasSkill(hay, k));
    return { role, matched };
  })
    .filter((s) => s.matched.length > 0)
    .sort((a, b) => b.matched.length - a.matched.length);
  if (scored.length === 0) return GENERIC_SUGGESTIONS.slice(0, limit);
  return scored.slice(0, limit).map(({ role, matched }) => ({
    title: role.title,
    reason: matchReason(matched, role.blurb, opts.cvText),
  }));
}

/**
 * Fill a short suggestion list (e.g. a Gemini reply that named only one
 * job) up to `limit` with template matches from the same profile text,
 * skipping titles already present. The top-up items come from the user's
 * own words/CV, never invented — the user complained of getting only
 * one recommendation, and a single option is not a choice.
 */
export function topUpSuggestions(
  existing: JobSuggestion[],
  text: string,
  limit = 3
): JobSuggestion[] {
  const out = [...existing];
  if (out.length >= limit) return out.slice(0, limit);
  const seen = new Set(out.map((s) => lower(s.title)));
  for (const s of suggestJobsFromText(text, limit)) {
    if (out.length >= limit) break;
    if (!seen.has(lower(s.title))) {
      seen.add(lower(s.title));
      out.push(s);
    }
  }
  return out;
}

/** Topic ids the user's own messages already cover. */
export function coveredTopics(
  messages: DiscoveryMessage[],
  profileText = ""
): string[] {
  // Task 10: the CV counts too. Before this, only the chat messages were
  // scanned, so a user who attached a CV (skills: javascript, python,
  // c++…) still counted as knowing nothing — the chat kept asking
  // questions instead of suggesting jobs, and "That's enough" did
  // nothing. The CV skills matrix is part of profileText.
  const hay = lower(`${profileTextFromMessages(messages)}\n${profileText}`);
  if (!hay.trim()) return [];
  return DISCOVERY_TOPICS.filter((t) =>
    t.keywords.some((k) => hay.includes(k))
  ).map((t) => t.id);
}

/** Topic ids the assistant has already asked about (template questions). */
export function askedTopics(messages: DiscoveryMessage[]): string[] {
  const asked = messages
    .filter((m) => m.role === "assistant")
    .map((m) => m.content);
  return DISCOVERY_TOPICS.filter((t) =>
    asked.some((a) => a.includes(t.question))
  ).map((t) => t.id);
}

/**
 * Next adaptive question (template engine): the first uncovered,
 * unasked topic, in priority order — goal first, then skills and
 * experience, then the rest. Returns null when enough is known.
 */
export function nextDiscoveryQuestion(
  messages: DiscoveryMessage[],
  profileText = ""
): { topic: string; question: string } | null {
  const covered = new Set(coveredTopics(messages, profileText));
  const asked = new Set(askedTopics(messages));
  const userText = profileTextFromMessages(messages);
  if (covered.size >= DISCOVERY_ENOUGH_TOPICS) return null;
  if (SUGGESTION_INTENT.test(userText) && covered.size >= 3) return null;
  for (const topic of DISCOVERY_TOPICS) {
    if (!covered.has(topic.id) && !asked.has(topic.id)) {
      return { topic: topic.id, question: topic.question };
    }
  }
  return null;
}

/** True when the user explicitly asked for suggestions ("That's enough…"). */
export function wantsSuggestions(messages: DiscoveryMessage[]): boolean {
  return SUGGESTION_INTENT.test(profileTextFromMessages(messages));
}

/** True when the chat knows enough to suggest jobs. */
export function readyToSuggest(
  messages: DiscoveryMessage[],
  profileText = ""
): boolean {
  const covered = coveredTopics(messages, profileText);
  if (covered.length >= DISCOVERY_ENOUGH_TOPICS) return true;
  const userText = profileTextFromMessages(messages);
  return SUGGESTION_INTENT.test(userText) && covered.length >= 3;
}

export interface GeminiDiscoveryReply {
  reply: string;
  suggestions: JobSuggestion[] | null;
  done: boolean;
}

/**
 * Parse a Gemini discovery reply. The model is asked for strict JSON
 * { reply, suggestions, done }; anything else returns null so the caller
 * can fall back to plain text (never crash, never invent suggestions).
 */
export function parseGeminiDiscoveryReply(
  raw: string
): GeminiDiscoveryReply | null {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const obj = parsed as Record<string, unknown>;
  if (typeof obj.reply !== "string" || obj.reply.trim().length === 0) return null;
  if (typeof obj.done !== "boolean") return null;
  let suggestions: JobSuggestion[] | null = null;
  if (obj.suggestions !== null && obj.suggestions !== undefined) {
    if (!Array.isArray(obj.suggestions)) return null;
    suggestions = [];
    for (const s of obj.suggestions.slice(0, 3)) {
      if (
        typeof s !== "object" ||
        s === null ||
        typeof (s as Record<string, unknown>).title !== "string" ||
        typeof (s as Record<string, unknown>).reason !== "string"
      ) {
        return null;
      }
      const item = s as { title: string; reason: string };
      if (!item.title.trim() || !item.reason.trim()) return null;
      suggestions.push({ title: item.title.trim().slice(0, 120), reason: item.reason.trim().slice(0, 300) });
    }
  }
  return { reply: obj.reply.trim().slice(0, 1200), suggestions, done: obj.done };
}

/** System prompt for the Gemini discovery chat (one question at a time). */
export function discoverySystemPrompt(profileText: string): string {
  return (
    `You are MockMate AI's career discovery interviewer. You are chatting with a job seeker in Pakistan to understand them and suggest jobs they could do. ` +
    `Speak confidently, warmly, and professionally — short, clear sentences, no filler words, no hesitation. Encourage the candidate to speak confidently. ` +
    `What you already know about them: ${profileText || "nothing yet"}. ` +
    `Ask ONE short, friendly question at a time about whatever is most useful next — their job goal, skills, strengths, weaknesses, experience, past projects, preferred work type (office/remote), location, salary expectations, languages, interests, or future goals. ` +
    `Follow up on what they say; ask what is missing; never repeat a question you already asked; never stick to a fixed list. ` +
    `When you know enough (their goal plus a few of skills/experience/strengths/work type/location), stop asking and suggest exactly 3 suitable jobs — never just one. ` +
    `Reply with ONLY strict JSON, no other text: {"reply": "<your message to the user>", "suggestions": [{"title": "<job title>", "reason": "<why it fits, from what they said>"}] or null, "done": true/false}. ` +
    `Suggestions must come from what the user actually said — never invent degrees, employers, or achievements. ` +
    `Be honest: you are an AI estimate, not a recruiter; suggestions are ideas for practice, not hiring decisions.`
  );
}

/** Validate the discover-chat request body. */
export function validateDiscoveryInput(body: unknown): {
  ok: boolean;
  error?: string;
  value?: { messages: DiscoveryMessage[]; cvId: number | null };
} {
  if (typeof body !== "object" || body === null) {
    return { ok: false, error: "Invalid request body." };
  }
  const { messages, cvId } = body as Record<string, unknown>;
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > 30) {
    return { ok: false, error: "messages must be a non-empty array (max 30)." };
  }
  const clean: DiscoveryMessage[] = [];
  for (const m of messages) {
    if (typeof m !== "object" || m === null) {
      return { ok: false, error: "Each message needs role and content." };
    }
    const msg = m as { role: unknown; content: unknown };
    if (msg.role !== "user" && msg.role !== "assistant") {
      return { ok: false, error: "Each message needs role and content." };
    }
    if (typeof msg.content !== "string" || msg.content.trim().length === 0 || msg.content.length > 1000) {
      return { ok: false, error: "Each message must be 1–1000 characters." };
    }
    clean.push({ role: msg.role, content: msg.content.trim() });
  }
  if (cvId !== undefined && cvId !== null && (!Number.isInteger(cvId) || (cvId as number) <= 0)) {
    return { ok: false, error: "cvId must be a positive integer." };
  }
  return { ok: true, value: { messages: clean, cvId: (cvId as number) ?? null } };
}
