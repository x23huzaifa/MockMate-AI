/**
 * CV Builder auto-fill helpers (pure, unit-tested).
 * The page opens a document filled from his LATEST uploaded CV; the
 * banner says what was filled and which boxes stayed empty.
 */

/** Client wait for "AI writing help": server answers within ~12 s. */
export const ASSIST_CLIENT_TIMEOUT_MS = 15_000;

export interface CvListEntry {
  id: number;
  status?: string;
  createdAt?: string;
}

/** Newest CV that parsed OK ("ready"), or null. */
export function latestReadyCvId(cvs: CvListEntry[]): number | null {
  const ready = cvs.filter((c) => c.status === undefined || c.status === "ready");
  if (ready.length === 0) return null;
  const newest = [...ready].sort((a, b) => {
    const t = Date.parse(b.createdAt ?? "") - Date.parse(a.createdAt ?? "");
    return Number.isNaN(t) || t === 0 ? b.id - a.id : t;
  })[0];
  return newest.id;
}

/** Second line of the banner: source file + boxes left empty. */
export function prefillBannerText(file: string, empty: string[]): string {
  const from = `From "${file}".`;
  if (empty.length === 0) return `${from} Pick a design and add anything missing.`;
  return `${from} Not found in your CV (left empty): ${empty.join(", ")}.`;
}
