/**
 * Whole-word skill matching (guide C-3, verified 2026-11-27).
 *
 * The old checks used plain `includes()`, so "java" matched "javascript",
 * "ui" matched "build", "sql" matched "mysql", and "data" matched
 * "database" — skills he never showed were counted as shown. This module
 * matches a skill only as a whole word, with a few spelling variants
 * (Node.js / nodejs / node js).
 */

/** Characters that belong to a skill token (C++, C#, Node.js, Power BI). */
const TOKEN_CHAR = "a-z0-9+#";

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Lower-case, collapse spaces and treat "-"/"_" like spaces. */
export function normaliseSkillText(s: string): string {
  return ` ${s.toLowerCase().replace(/[-_/]+/g, " ").replace(/\s+/g, " ")} `;
}

/**
 * Other names for the same skill (lower case). Kept short on purpose:
 * only names that really mean the same thing.
 */
const SKILL_ALIASES: Record<string, string[]> = {
  "rest api": ["restful api", "rest apis", "restful apis"],
  "rest apis": ["restful api", "rest api", "restful apis"],
  "node.js": ["node"],
  "postgresql": ["postgres"],
  "ci cd": ["cicd"],
};

/**
 * "api" <-> "apis", "framework" <-> "frameworks". Only the LAST word
 * changes, and only words of 3+ letters, so "C" never becomes "CS" and
 * "AWS" never loses its "s".
 */
export function pluralForms(phrase: string): string[] {
  const words = phrase.split(" ");
  const last = words[words.length - 1] ?? "";
  if (!/^[a-z]{3,}$/.test(last)) return [];
  const head = words.slice(0, -1).join(" ");
  const join = (w: string) => (head ? `${head} ${w}` : w);
  if (last.endsWith("s")) {
    // "apis" -> "api"; never touch "ss" endings like "express" or 3-letter words like "aws".
    if (last.length > 3 && !last.endsWith("ss")) return [join(last.slice(0, -1))];
    return [];
  }
  return [join(`${last}s`)];
}

/** Spellings that mean the same skill. */
function variants(skill: string): string[] {
  const k = normaliseSkillText(skill).trim();
  const out = new Set([k]);
  if (k.endsWith(".js")) {
    const base = k.slice(0, -3);
    out.add(`${base}js`);
    out.add(`${base} js`);
  }
  if (k.endsWith("js") && !k.endsWith(".js") && k.length > 3) out.add(`${k.slice(0, -2)}.js`);
  // Fix 2026-11-29 (QA: "REST APIs" on the CV was shown as missing):
  // singular and plural mean the same skill.
  for (const v of [...out]) for (const p of pluralForms(v)) out.add(p);
  for (const alias of SKILL_ALIASES[k] ?? []) out.add(alias);
  return [...out].filter((v) => v.length > 0);
}

/** True when `skill` appears in `text` as a whole word (case-insensitive). */
export function textHasSkill(text: string, skill: string): boolean {
  const hay = normaliseSkillText(text);
  return variants(skill).some((v) => {
    if (v.length < 2 && !/[+#]/.test(v)) return false;
    const re = new RegExp(`(?<![${TOKEN_CHAR}])${escapeRe(v)}(?![${TOKEN_CHAR}]|\\.[a-z0-9])`, "i");
    return re.test(hay);
  });
}

/** Members of `skills` that appear in `text` as whole words. */
export function skillsInText(text: string, skills: readonly string[]): string[] {
  return skills.filter((s) => textHasSkill(text, s));
}
