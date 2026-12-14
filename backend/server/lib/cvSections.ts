/**
 * CV Builder auto-fill: read the SECTIONS of an uploaded CV's text
 * (Summary, Experience, Projects, Education, Skills, Languages,
 * Certifications) plus the headline / address line under the name.
 *
 * Plain rules, no AI. Honesty rule: every value is copied from the CV
 * text itself — a section that is not found stays empty. Nothing is
 * invented, reworded or guessed.
 */

export interface CvSectionEntry {
  /** The entry's first line without the "(2022 – 2026)" part. */
  title: string;
  /** "2022 – 2026", "2024 – Present" … or "" when the CV has none. */
  years: string;
  /** The lines under the entry, wrapped lines joined back together. */
  lines: string[];
}

export interface CvSections {
  headline: string;
  address: string;
  summary: string;
  skills: string[];
  languages: string[];
  certifications: string[];
  experience: CvSectionEntry[];
  projects: CvSectionEntry[];
  education: CvSectionEntry[];
}

type SectionKey =
  | "summary"
  | "skills"
  | "languages"
  | "certifications"
  | "experience"
  | "projects"
  | "education";

/** Heading words → section. A heading is a short line on its own. */
const HEADINGS: [RegExp, SectionKey][] = [
  [/^(professional |career )?(summary|profile|objective|about me)$/i, "summary"],
  [/^(technical |key |core )?skills( & tools| and tools)?$/i, "skills"],
  [/^languages?( spoken)?$/i, "languages"],
  [/^(certifications?|certificates?|courses|licen[cs]es)$/i, "certifications"],
  [/^(work |professional )?experience$|^(employment|work) history$/i, "experience"],
  [/^(academic |personal |key )?projects$/i, "projects"],
  [/^(education|academics?|qualifications?|academic background)$/i, "education"],
];

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const URL_RE = /(https?:\/\/|www\.|github\.com|linkedin\.com)/i;
const PHONE_RE = /\+?\d[\d\s().-]{6,}\d/;
/** "(2022 – 2026)", "(2024 - Present)", "2019" at the end of a line. */
const YEARS_RE = /\s*\(?((?:19|20)\d{2}(?:\s*[–—-]\s*(?:(?:19|20)\d{2}|present|now|current))?)\)?\s*$/i;
const DEGREE_RE =
  /\b(BS|BSc|B\.?Sc|BE|BA|BBA|BCS|MS|MSc|M\.?Sc|MA|MBA|MCS|MPhil|PhD|Bachelor|Master|Matric|FSc|F\.Sc|ICS|Intermediate|HSSC|SSC|A[- ]Levels?|O[- ]Levels?|Diploma)\b/;
const ADDRESS_WORDS_RE = /\b(address|street|road|town|block|sector|pakistan|city)\b/i;

function headingOf(line: string): SectionKey | null {
  const t = line.trim().replace(/:$/, "");
  if (t.length === 0 || t.length > 40) return null;
  for (const [re, key] of HEADINGS) if (re.test(t)) return key;
  return null;
}

/**
 * PDF text breaks long sentences into several lines. Join a line onto the
 * previous one when the previous line ended mid-sentence (pdf-parse leaves
 * a trailing space there) or the new line starts with a small letter.
 */
function joinWrapped(rawLines: string[]): string[] {
  const out: string[] = [];
  let carry = false;
  for (const raw of rawLines) {
    const line = raw.trim();
    if (!line) {
      carry = false;
      continue;
    }
    const startsLower = /^[a-z(]/.test(line);
    if (out.length > 0 && (carry || startsLower)) {
      out[out.length - 1] = `${out[out.length - 1]} ${line}`;
    } else {
      // Drop a leading bullet. Word/Symbol-font PDFs use a private-use
      // character (U+F0B7 etc.) that shows as a box "□", so drop those too.
      out.push(line.replace(/^[•·\-*▪●◦\uF000-\uF0FF]\s*/u, ""));
    }
    carry = /\s$/.test(raw) && !/[.!?:]\s*$/.test(raw);
  }
  return out;
}

/** An entry's first line: has a " — " separator or ends with years. */
function isEntryTitle(line: string): boolean {
  return / [—–] | \| /.test(line) || YEARS_RE.test(line);
}

function splitYears(line: string): { title: string; years: string } {
  const m = line.match(YEARS_RE);
  if (!m || m.index === undefined) return { title: line.trim(), years: "" };
  return { title: line.slice(0, m.index).trim(), years: m[1].trim() };
}

function toEntries(lines: string[]): CvSectionEntry[] {
  const entries: CvSectionEntry[] = [];
  for (const line of lines) {
    if (isEntryTitle(line) || entries.length === 0) {
      const { title, years } = splitYears(line);
      entries.push({ title, years, lines: [] });
    } else {
      entries[entries.length - 1].lines.push(line);
    }
  }
  return entries;
}

/** "Languages: JavaScript, TypeScript" lines → ["JavaScript", "TypeScript"]. */
function toList(lines: string[]): string[] {
  const items: string[] = [];
  for (const line of lines) {
    const values = line.includes(":") ? line.slice(line.indexOf(":") + 1) : line;
    for (const v of values.split(/[,;•·|]/)) {
      const t = v.trim().replace(/\.$/, "");
      if (t && !items.some((x) => x.toLowerCase() === t.toLowerCase())) items.push(t);
    }
  }
  return items;
}

/** Headline + address from the lines between the name and the first heading. */
function readHeader(headerLines: string[]): { headline: string; address: string } {
  let headline = "";
  let address = "";
  // Line 0 is the name (the field parser already reads it).
  for (const line of headerLines.slice(1)) {
    const explicit = line.match(/^address\s*:\s*(.+)$/i);
    if (explicit) {
      address = address || explicit[1].trim();
      continue;
    }
    for (const part of line.split(/\s[|•·]\s/)) {
      const p = part.trim();
      if (!p || EMAIL_RE.test(p) || URL_RE.test(p) || PHONE_RE.test(p)) continue;
      if (p.includes(",") && ADDRESS_WORDS_RE.test(p)) address = address || p;
      else if (p.includes(",") && /^[A-Z][a-z]+(?:\s[A-Z][a-z]+)*,\s*[A-Z][a-z]+/.test(p) && headline) address = address || p;
      else headline = headline || p;
    }
  }
  return { headline, address };
}

export function extractCvSections(rawText: string): CvSections {
  const result: CvSections = {
    headline: "",
    address: "",
    summary: "",
    skills: [],
    languages: [],
    certifications: [],
    experience: [],
    projects: [],
    education: [],
  };
  if (typeof rawText !== "string" || !rawText.trim()) return result;

  // Group raw lines under their heading.
  const groups = new Map<SectionKey, string[]>();
  const header: string[] = [];
  let current: SectionKey | null = null;
  for (const raw of rawText.split(/\r?\n/)) {
    const key = headingOf(raw);
    if (key) {
      current = groups.has(key) ? null : key; // a 2nd "Skills" heading is ignored
      if (current) groups.set(current, []);
      continue;
    }
    if (current) groups.get(current)!.push(raw);
    else if (groups.size === 0 && raw.trim()) header.push(raw.trim());
  }

  Object.assign(result, readHeader(header));
  const lines = (k: SectionKey) => joinWrapped(groups.get(k) ?? []);
  result.summary = lines("summary").join(" ");
  result.skills = toList(lines("skills"));
  result.languages = toList(lines("languages"));
  result.certifications = lines("certifications");
  result.experience = toEntries(lines("experience"));
  result.projects = toEntries(lines("projects"));
  result.education = toEntries(lines("education"));
  return result;
}

/**
 * "BS Computer Science — The Islamia University of Bahawalpur" → which side
 * is the degree? The side with a degree word; otherwise the whole line is
 * the school.
 */
export function splitEducationTitle(title: string): { school: string; degree: string } {
  const parts = title.split(/\s[—–|]\s|,\s(?=[A-Z])/).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const degreeIdx = parts.findIndex((p) => DEGREE_RE.test(p));
    if (degreeIdx >= 0) {
      const degree = parts[degreeIdx];
      const school = parts.filter((_, i) => i !== degreeIdx).join(", ");
      return { school, degree };
    }
  }
  return DEGREE_RE.test(title) && parts.length === 1
    ? { school: "", degree: title.trim() }
    : { school: title.trim(), degree: "" };
}
