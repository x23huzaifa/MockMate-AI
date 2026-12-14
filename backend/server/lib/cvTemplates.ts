/**
 * CV Builder template (style) ids — server side.
 *
 * The 4 current styles are classic / modern / minimal / executive.
 * Documents saved before the redesign used "professional" (and modern /
 * minimal), so the API still ACCEPTS those old ids and stores / returns
 * the new id instead: professional → executive. Anything unknown that is
 * already in the database reads back as classic.
 *
 * Mirrors client/src/lib/cvStyles.ts; a test checks the two lists match.
 */
export const CV_TEMPLATE_IDS = [
  "classic",
  "modern",
  "minimal",
  "executive",
] as const;

export type CvTemplateId = (typeof CV_TEMPLATE_IDS)[number];

export const DEFAULT_CV_TEMPLATE: CvTemplateId = "classic";

/** Old id → new id. */
const LEGACY_TEMPLATE_IDS: Record<string, CvTemplateId> = {
  professional: "executive",
};

/** Accept new ids and legacy ids; reject everything else. */
export function isValidTemplate(value: unknown): boolean {
  return (
    typeof value === "string" &&
    ((CV_TEMPLATE_IDS as readonly string[]).includes(value) ||
      Object.hasOwn(LEGACY_TEMPLATE_IDS, value))
  );
}

/** Map any stored/sent value to a current id (unknown → classic). */
export function normalizeTemplate(value: unknown): CvTemplateId {
  if (typeof value !== "string") return DEFAULT_CV_TEMPLATE;
  if ((CV_TEMPLATE_IDS as readonly string[]).includes(value)) {
    return value as CvTemplateId;
  }
  return Object.hasOwn(LEGACY_TEMPLATE_IDS, value)
    ? LEGACY_TEMPLATE_IDS[value]
    : DEFAULT_CV_TEMPLATE;
}

export const TEMPLATE_ERROR = `Template must be one of: ${CV_TEMPLATE_IDS.join(", ")}.`;
