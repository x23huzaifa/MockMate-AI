/**
 * Result-page summary helpers (2026-12-21 redesign): the closing
 * suggestion ("focus on this") and the practice description ("practise
 * this next") are built only from the real result — missing CV skills
 * and their tips, the per-answer improvements, STAR gaps and the
 * English guidance. Nothing is invented; when the result has none of
 * that, an honest mode-based next step is returned.
 */
import type { FinishResult } from "./liveInterviewApi";

/** "12 min 30 sec" / "45 sec" / "1 hr 5 min". Null when unknown. */
export function formatDuration(totalSeconds: number | null | undefined): string | null {
  if (typeof totalSeconds !== "number" || !Number.isFinite(totalSeconds) || totalSeconds <= 0) return null;
  const s = Math.round(totalSeconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return m > 0 ? `${h} hr ${m} min` : `${h} hr`;
  if (m > 0) return sec > 0 ? `${m} min ${sec} sec` : `${m} min`;
  return `${sec} sec`;
}

function missingSkills(r: FinishResult) {
  return (r.skillGap ?? []).filter((x) => x.status === "missing");
}

/** The one thing to focus on most, from the real result. */
export function focusSuggestion(r: FinishResult): string {
  const missing = missingSkills(r);
  if (missing.length > 0) {
    const first = missing[0];
    return first.tip
      ? `Focus most on ${first.skill}. ${first.tip}`
      : `Focus most on ${first.skill} — it is needed for ${r.targetRole || "this role"} and is not on your CV yet.`;
  }
  const weak = r.englishGuidance?.weakAreas?.[0];
  if (weak) return `Focus most on this English area: ${weak}`;
  const improve = (r.answerFeedback ?? []).find((f) => f.improve?.trim())?.improve?.trim();
  if (improve) return `Focus most on your answers: ${improve}`;
  if (r.mode === "teach")
    return "Focus on speaking a little English every day — short daily answers build fluency faster than one long session.";
  return "Focus on giving one clear example with a result in every answer — that is what interviewers remember.";
}

/** What to practise next, as short concrete steps from the real result. */
export function practiceNext(r: FinishResult): string[] {
  const steps: string[] = [];
  for (const x of missingSkills(r).slice(0, 3)) {
    steps.push(x.tip ? `Learn ${x.skill}: ${x.tip}` : `Learn ${x.skill} and add a small project or example to your CV.`);
  }
  const starMissing = new Set<string>();
  for (const f of r.answerFeedback ?? []) for (const m of f.starMissing ?? []) starMissing.add(m);
  if (starMissing.size > 0) {
    steps.push(
      `Practise STAR answers — your stories missed: ${[...starMissing].join(", ")}. Say the situation, your task, your action and the result.`
    );
  }
  for (const line of r.englishGuidance?.plan ?? []) {
    if (steps.length >= 5) break;
    steps.push(line);
  }
  const englishFixes = r.englishCheck?.items?.length ?? 0;
  if (englishFixes > 0 && steps.length < 5) {
    steps.push(`Redo the ${englishFixes} English sentence${englishFixes === 1 ? "" : "s"} Sara corrected, out loud, until they feel natural.`);
  }
  if (steps.length === 0) {
    steps.push(
      r.mode === "teach"
        ? "Do one more English Spoken session tomorrow on a new topic, and reuse today's corrected sentences."
        : "Do one more practice session for the same role and try to beat this result."
    );
  }
  return steps.slice(0, 5);
}
