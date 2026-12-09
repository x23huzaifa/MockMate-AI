/**
 * Resume tailoring — CV + job description, computed locally.
 *
 * HONESTY: this is keyword overlap between the candidate's own CV skills
 * and the words in the job description they pasted. It is NOT a hiring
 * score, NOT a recruiter judgment, and it never invents skills, degrees or
 * employers. "Missing" means only "this word is in the job description
 * and not in your CV skills" — it does not mean you lack the skill.
 * No LLM call is made; the result is deterministic and reproducible.
 */

const STOPWORDS = new Set([
  "the", "and", "for", "with", "you", "your", "our", "are", "will", "can",
  "have", "has", "this", "that", "from", "into", "per", "etc", "about",
  "work", "team", "role", "job", "company", "experience", "years", "year",
  "strong", "good", "great", "ability", "skills", "skill", "using", "use",
  "looking", "join", "help", "make", "also", "well", "must", "should",
]);

export interface TailorResult {
  targetRole: string;
  /** 0–100: share of job-description keywords present in the CV skills. */
  matchScore: number;
  /** JD keywords found in the CV skills (with how often the JD mentions them). */
  present: Array<{ keyword: string; mentions: number }>;
  /** JD keywords absent from the CV skills. */
  missing: Array<{ keyword: string; mentions: number }>;
  /** CV skills reordered by how often the JD mentions them (most relevant first). */
  suggestedOrder: string[];
  /** Actionable suggestions derived only from the missing keywords. */
  suggestions: string[];
  /** Keywords extracted from the JD, in frequency order. */
  jdKeywords: Array<{ keyword: string; mentions: number }>;
  disclaimer: string;
}

export const TAILOR_DISCLAIMER =
  "This is keyword overlap between your CV skills and the job description you pasted — not a hiring score. A missing keyword only means it is not listed on your CV; add evidence for it only if you actually have it.";

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9+#.]+/g, " ")
    .split(/\s+/)
    .map((t) => t.replace(/^\.+|\.+$/g, ""))
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

function normalizeSkill(skill: string): string {
  return skill.toLowerCase().replace(/[^a-z0-9+#.]+/g, " ").trim();
}

/** Pure computation — no DB, no network, no LLM. */
export function tailorResume(input: {
  cvSkills: string[];
  jobDescription: string;
  targetRole?: string;
}): TailorResult {
  const targetRole = (input.targetRole ?? "").trim() || "Target role";
  const cvSkills = (input.cvSkills ?? [])
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 50);
  const cvNormalized = new Set(cvSkills.map(normalizeSkill));

  const counts = new Map<string, number>();
  for (const token of tokenize(input.jobDescription ?? "")) {
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  const jdKeywords = [...counts.entries()]
    .map(([keyword, mentions]) => ({ keyword, mentions }))
    .sort((a, b) => b.mentions - a.mentions || a.keyword.localeCompare(b.keyword))
    .slice(0, 30);

  const present: TailorResult["present"] = [];
  const missing: TailorResult["missing"] = [];
  for (const kw of jdKeywords) {
    // A JD keyword matches a CV skill when it equals it or is contained in it.
    const hit = [...cvNormalized].some(
      (skill) => skill === kw.keyword || skill.includes(kw.keyword)
    );
    if (hit) present.push(kw);
    else missing.push(kw);
  }

  const matchScore =
    jdKeywords.length === 0
      ? 0
      : Math.round((present.length / jdKeywords.length) * 100);

  const suggestedOrder = [...cvSkills].sort((a, b) => {
    const freq = (skill: string) => {
      const n = normalizeSkill(skill);
      return jdKeywords.find((k) => n === k.keyword || n.includes(k.keyword))?.mentions ?? 0;
    };
    return freq(b) - freq(a);
  });

  const suggestions = missing.slice(0, 5).map(
    (m) =>
      `The job description mentions "${m.keyword}" ${m.mentions} time${m.mentions === 1 ? "" : "s"} — add a real example of it to your CV only if you have done it.`
  );

  return { targetRole, matchScore, present, missing, suggestedOrder, suggestions, jdKeywords, disclaimer: TAILOR_DISCLAIMER };
}

/** Validate a tailoring request body — pure, testable, no DB. */
export function validateTailorInput(body: unknown): {
  ok: boolean;
  value?: { cvSkills: string[]; jobDescription: string; targetRole?: string };
  error?: string;
} {
  if (typeof body !== "object" || body === null) {
    return { ok: false, error: "Invalid input." };
  }
  const b = body as { cvSkills?: unknown; jobDescription?: unknown; targetRole?: unknown };
  const jobDescription =
    typeof b.jobDescription === "string" ? b.jobDescription.trim() : "";
  if (jobDescription.length < 20) {
    return { ok: false, error: "jobDescription must be at least 20 characters." };
  }
  if (jobDescription.length > 10000) {
    return { ok: false, error: "jobDescription is too long (max 10,000 characters)." };
  }
  const cvSkills = Array.isArray(b.cvSkills)
    ? b.cvSkills.filter((s): s is string => typeof s === "string").map((s) => s.trim()).filter(Boolean).slice(0, 50)
    : [];
  const targetRole =
    typeof b.targetRole === "string" && b.targetRole.trim()
      ? b.targetRole.trim().slice(0, 200)
      : undefined;
  return { ok: true, value: { cvSkills, jobDescription, targetRole } };
}
