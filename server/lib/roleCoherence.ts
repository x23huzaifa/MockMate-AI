/**
 * Role / CV coherence — Task 10, issue #1.
 *
 * ROOT CAUSE (verified in code + the user's screenshots): nothing ever
 * checked that the job a user is interviewed for agrees with their CV.
 * - Discovery suggested "Customer Support Executive" from the generic
 *   starter list whenever the user's own words had no skill keywords —
 *   and the bare soft skill "communication" alone matched that role.
 * - Interview creation (POST /interviews) accepted ANY jobProfileId +
 *   cvId pair with no check at all.
 * - The template question bank then ranked technical questions by CV
 *   skills (python/c++ → the OOP question) even for a non-technical
 *   role, so the greeting said "Customer Support Executive" while the
 *   question asked about encapsulation/inheritance/polymorphism.
 *
 * This module is the single shared definition of "non-technical role"
 * and "technical skill" used by discovery, interview creation, and
 * both question providers, so the role, greeting, and questions can
 * never silently disagree again.
 */

/** Roles whose interviews must never contain programming questions. */
export const NON_TECHNICAL_ROLES: Array<{ title: string; keywords: string[] }> = [
  { title: "Customer Support Executive", keywords: ["customer support", "customer service", "support executive", "call center", "helpdesk"] },
  { title: "Sales Executive", keywords: ["sales executive", "sales"] },
  { title: "Teacher", keywords: ["teacher", "teaching", "tutor"] },
  { title: "Accountant", keywords: ["accountant", "accounting"] },
  { title: "Content Writer", keywords: ["content writer", "content writing"] },
  { title: "Digital Marketer", keywords: ["digital marketer", "digital marketing"] },
  { title: "Graphic Designer", keywords: ["graphic designer"] },
];

/** Lowercase skill tokens that mark a CV as a programming CV. */
export const TECH_SKILL_KEYWORDS = [
  "javascript",
  "typescript",
  "python",
  "java",
  "c++",
  "c#",
  "react",
  "node",
  "html",
  "css",
  "sql",
  "mysql",
  "git",
  "github",
  "programming",
  "coding",
  "api",
  "frontend",
  "backend",
  "full-stack",
  "full stack",
  "web development",
  "software",
];

function lower(text: string): string {
  return text.toLowerCase();
}

/** True when the job title is (or contains) a known non-technical role. */
export function isNonTechnicalRole(jobTitle: string): boolean {
  const hay = lower(jobTitle);
  return NON_TECHNICAL_ROLES.some(
    (r) =>
      hay.includes(lower(r.title)) ||
      r.keywords.some((k) => hay.includes(k))
  );
}

/** How many of the CV skills are programming skills (0 when none). */
export function countTechSkills(cvSkills: string[]): number {
  const hay = lower(cvSkills.join(" "));
  return TECH_SKILL_KEYWORDS.filter((k) => hay.includes(k)).length;
}

export interface RoleCvCoherence {
  ok: boolean;
  /** Human-readable reason when ok is false (safe to show the user). */
  reason?: string;
}

/**
 * A clear mismatch: a non-technical role paired with a CV that is
 * plainly a programming CV (two or more technical skills). One
 * technical skill is not enough to block — e.g. a support candidate
 * who knows a little Excel-adjacent SQL — but two is a real signal
 * that the wrong job was picked (usually the generic starter list).
 */
export function checkRoleCvCoherence(
  jobTitle: string,
  cvSkills: string[]
): RoleCvCoherence {
  if (!isNonTechnicalRole(jobTitle)) return { ok: true };
  const techCount = countTechSkills(cvSkills);
  if (techCount >= 2) {
    return {
      ok: false,
      reason:
        `Your CV shows programming skills (${cvSkills.filter((s) => TECH_SKILL_KEYWORDS.some((k) => lower(s).includes(k))).slice(0, 4).join(", ")}) ` +
        `but this interview is for ${jobTitle}. Pick a job that matches your CV — ` +
        `for example a developer role — or continue without a CV.`,
    };
  }
  return { ok: true };
}
