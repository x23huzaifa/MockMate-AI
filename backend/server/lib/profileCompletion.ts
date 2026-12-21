/**
 * Profile completion rules (2026-12-21).
 *
 * A profile is complete only when every required field is filled:
 * country, city, education, current status/role (and the post, when
 * employed), experience level (dropdown), target industry and skills.
 * Phone, LinkedIn/GitHub/portfolio links and current job title are
 * optional. The server computes completeness so the dashboard
 * notification and Sara's goal context agree with the form.
 */

export const CURRENT_STATUSES = [
  { value: "student", label: "Student" },
  { value: "employed", label: "Employed" },
  { value: "intern", label: "Intern" },
  { value: "freelancer", label: "Freelancer" },
  { value: "job-seeker", label: "Job seeker" },
] as const;

export const EXPERIENCE_LEVELS = [
  { value: "student-no-experience", label: "Student / no experience" },
  { value: "internship", label: "Internship" },
  { value: "remote-job", label: "Remote job" },
  { value: "freelance", label: "Freelance" },
  { value: "junior", label: "Junior" },
  { value: "mid-level", label: "Mid-level" },
  { value: "senior", label: "Senior" },
  { value: "lead-manager", label: "Lead / Manager" },
] as const;

export function isCurrentStatus(v: unknown): boolean {
  return CURRENT_STATUSES.some((s) => s.value === v);
}

export function isExperienceLevel(v: unknown): boolean {
  return EXPERIENCE_LEVELS.some((s) => s.value === v);
}

export function statusLabel(v: string | null | undefined): string {
  return CURRENT_STATUSES.find((s) => s.value === v)?.label ?? (v ?? "");
}

export function experienceLabel(v: string | null | undefined): string {
  return EXPERIENCE_LEVELS.find((s) => s.value === v)?.label ?? (v ?? "");
}

export interface CompletableProfile {
  country?: string | null;
  city?: string | null;
  education?: string | null;
  currentStatus?: string | null;
  currentPost?: string | null;
  experienceLevel?: string | null;
  industry?: string | null;
  skills?: string[] | null;
}

export interface ProfileCompletion {
  complete: boolean;
  /** Labels of the required fields still missing, in form order. */
  missing: string[];
}

const filled = (v: string | null | undefined) => typeof v === "string" && v.trim().length > 0;

export function profileCompletion(p: CompletableProfile): ProfileCompletion {
  const missing: string[] = [];
  if (!filled(p.country)) missing.push("Country");
  if (!filled(p.city)) missing.push("City");
  if (!filled(p.education)) missing.push("Education");
  if (!filled(p.currentStatus)) missing.push("Current status / role");
  if (p.currentStatus === "employed" && !filled(p.currentPost)) {
    missing.push("Current post");
  }
  if (!filled(p.experienceLevel)) missing.push("Experience level");
  if (!filled(p.industry)) missing.push("Target industry");
  if (!p.skills || p.skills.filter((s) => s.trim().length > 0).length === 0) {
    missing.push("Skills");
  }
  return { complete: missing.length === 0, missing };
}

export interface GoalProfile extends CompletableProfile {
  targetRole?: string | null;
  currentJobTitle?: string | null;
}

/**
 * One plain line telling Sara the candidate's main goal, built only
 * from fields the user actually saved (empty string when nothing is
 * saved — Sara then behaves exactly as before).
 */
export function candidateGoalLine(p: GoalProfile | null | undefined): string {
  if (!p) return "";
  const parts: string[] = [];
  if (filled(p.currentStatus)) {
    parts.push(
      p.currentStatus === "employed" && filled(p.currentPost)
        ? `currently employed as ${p.currentPost!.trim()}`
        : `currently a ${statusLabel(p.currentStatus).toLowerCase()}`
    );
  }
  if (filled(p.currentJobTitle)) parts.push(`current job title: ${p.currentJobTitle!.trim()}`);
  if (filled(p.education)) parts.push(`education: ${p.education!.trim()}`);
  if (filled(p.experienceLevel)) parts.push(`experience level: ${experienceLabel(p.experienceLevel)}`);
  if (filled(p.industry)) parts.push(`wants to work in the ${p.industry!.trim()} industry`);
  if (filled(p.targetRole)) parts.push(`target role: ${p.targetRole!.trim()}`);
  const skills = (p.skills ?? []).filter((s) => s.trim().length > 0);
  if (skills.length > 0) parts.push(`skills: ${skills.join(", ")}`);
  if (filled(p.city) || filled(p.country)) {
    parts.push(`based in ${[p.city, p.country].filter(filled).map((x) => x!.trim()).join(", ")}`);
  }
  return parts.join("; ");
}
