/**
 * CV Builder helpers (guide C-5, 2026-11-27).
 */

/** Trim, drop empties and case-insensitive duplicates; keeps the first spelling. */
export function dedupeSkills(list: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const s = raw.replace(/\s+/g, " ").trim();
    const k = s.toLowerCase();
    if (!s || seen.has(k)) continue;
    seen.add(k);
    out.push(s);
  }
  return out;
}

/** Stable fingerprint of what the user can edit, to detect unsaved changes. */
export function cvSnapshot(title: string, template: string, content: unknown): string {
  return JSON.stringify([title, template, content]);
}

export const UNSAVED_CV_MESSAGE = "You have unsaved changes in this CV. Leave without saving?";
