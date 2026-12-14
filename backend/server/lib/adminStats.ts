/**
 * Admin Stats tab (guide D-2, 2026-11-27): counts only — never transcripts,
 * answers, CV text or emails (same privacy rule as the rest of /admin).
 */
export interface AdminStats {
  users: { total: number; admins: number; newLast7Days: number };
  cvs: { total: number; ready: number; failed: number };
  liveInterviews: { total: number; last7Days: number };
  contactMessages: { total: number; new: number };
}

export interface StatusCount {
  key: string | null;
  n: number | string;
}

/** Turns grouped `count(*)` rows into a plain status → number map. */
export function countsByKey(rows: StatusCount[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) {
    const k = r.key ?? "unknown";
    out[k] = (out[k] ?? 0) + Number(r.n);
  }
  return out;
}

function sum(m: Record<string, number>): number {
  return Object.values(m).reduce((a, b) => a + b, 0);
}

export function buildAdminStats(input: {
  usersByRole: StatusCount[];
  newUsers7d: number | string;
  cvsByStatus: StatusCount[];
  liveTotal: number | string;
  live7d: number | string;
  contactByStatus: StatusCount[];
}): AdminStats {
  const roles = countsByKey(input.usersByRole);
  const cvs = countsByKey(input.cvsByStatus);
  const contact = countsByKey(input.contactByStatus);
  return {
    users: { total: sum(roles), admins: roles.admin ?? 0, newLast7Days: Number(input.newUsers7d) },
    cvs: { total: sum(cvs), ready: cvs.ready ?? 0, failed: cvs.failed ?? 0 },
    liveInterviews: { total: Number(input.liveTotal), last7Days: Number(input.live7d) },
    contactMessages: { total: sum(contact), new: contact.new ?? 0 },
  };
}
