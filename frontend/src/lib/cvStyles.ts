/**
 * CV styles — the single list of the 4 looks the CV Builder offers.
 *
 * The user picks a style FIRST, then fills in the data. The same style id
 * drives three renderers so they always match:
 *   - the live web preview   (client/src/pages/CvPreview.tsx + CvPaper.css)
 *   - the HTML download      (the preview's own markup + CvPaper.css)
 *   - the PDF download       (client/src/lib/cvPdf.ts, jsPDF)
 *
 * Colours live here once; the preview receives them as CSS variables and
 * the PDF converts them to RGB, so a colour change happens in one place.
 * Pure module (no DOM) so it runs in vitest under node.
 */
import type { CvPdfContent } from "./cvPdf";

export type CvStyleId = "classic" | "modern" | "minimal" | "executive";

export interface CvStyle {
  id: CvStyleId;
  label: string;
  /** One line shown under the style card. */
  blurb: string;
  /** Typeface family for headings: serif (Georgia / Times) or sans. */
  headingFont: "serif" | "sans";
  /** Main brand colour of the style (header band, sidebar, rules). */
  primary: string;
  /** Second colour (section headings, accent line). */
  accent: string;
  /** Can show a photo. Classic stays photo-free (safest for ATS). */
  supportsPhoto: boolean;
}

export const CV_STYLES: readonly CvStyle[] = [
  {
    id: "classic",
    label: "Classic",
    blurb: "One column, serif headings — safest for ATS screening.",
    headingFont: "serif",
    primary: "#1F1B2E",
    accent: "#5B34C4",
    supportsPhoto: false,
  },
  {
    id: "modern",
    label: "Modern",
    blurb: "Two columns with a deep violet sidebar for contact and skills.",
    headingFont: "sans",
    primary: "#2E2257",
    accent: "#7850DC",
    supportsPhoto: true,
  },
  {
    id: "minimal",
    label: "Minimal",
    blurb: "Lots of white space and thin rules — calm and clean.",
    headingFont: "sans",
    primary: "#171327",
    accent: "#8A7FA8",
    supportsPhoto: true,
  },
  {
    id: "executive",
    label: "Executive",
    blurb: "Strong dark header band with a warm peach accent line.",
    headingFont: "serif",
    primary: "#221B3A",
    accent: "#E9894A",
    supportsPhoto: true,
  },
];

export const DEFAULT_CV_STYLE: CvStyleId = "classic";

/**
 * Old saved documents used "modern" | "minimal" | "professional".
 * Map them onto the new ids so nothing breaks: professional → executive,
 * anything unknown → classic. (Mirrors server/lib/cvTemplates.ts.)
 */
export function normalizeCvStyle(value: unknown): CvStyleId {
  if (value === "professional") return "executive";
  const found = CV_STYLES.find((s) => s.id === value);
  return found ? found.id : DEFAULT_CV_STYLE;
}

export function getCvStyle(value: unknown): CvStyle {
  const id = normalizeCvStyle(value);
  return CV_STYLES.find((s) => s.id === id) ?? CV_STYLES[0];
}

/** "#1E3A5F" → [30, 58, 95] for jsPDF colour calls. */
export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ---------------------------------------------------------------------------
// Section model shared by preview, HTML and PDF (same order, same titles).
// ---------------------------------------------------------------------------

export type CvSectionKey =
  | "summary"
  | "skills"
  | "experience"
  | "projects"
  | "education"
  | "certifications"
  | "languages";

export const SECTION_TITLES: Record<CvSectionKey, string> = {
  summary: "Summary",
  skills: "Skills",
  experience: "Experience",
  projects: "Projects",
  education: "Education",
  certifications: "Certifications",
  languages: "Languages",
};

const SECTION_ORDER: CvSectionKey[] = [
  "summary",
  "skills",
  "experience",
  "projects",
  "education",
  "certifications",
  "languages",
];

/** Short list-like sections that the Modern style puts in its sidebar. */
const SIDEBAR_KEYS: CvSectionKey[] = ["skills", "languages", "certifications"];

/** True when the section has something to show (empty ones are skipped). */
export function hasSection(c: CvPdfContent, key: CvSectionKey): boolean {
  return key === "summary" ? c.summary.trim() !== "" : c[key].length > 0;
}

/**
 * Which non-empty sections go where. Modern splits them between a sidebar
 * and the main column; every other style uses one main column.
 */
export function sectionLayout(
  c: CvPdfContent,
  style: CvStyleId
): { sidebar: CvSectionKey[]; main: CvSectionKey[] } {
  const present = SECTION_ORDER.filter((k) => hasSection(c, k));
  if (style !== "modern") return { sidebar: [], main: present };
  return {
    sidebar: present.filter((k) => SIDEBAR_KEYS.includes(k)),
    main: present.filter((k) => !SIDEBAR_KEYS.includes(k)),
  };
}

/** Email · phone, skipping blanks. */
export function contactParts(c: CvPdfContent): string[] {
  return [c.email.trim(), c.phone.trim(), (c.address ?? "").trim()].filter(Boolean);
}

/** "Degree, 2022–2026" style joins that skip blanks. */
export function joinNonEmpty(parts: string[], sep: string): string {
  return parts
    .map((p) => p.trim())
    .filter(Boolean)
    .join(sep);
}
