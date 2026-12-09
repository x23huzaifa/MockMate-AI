/**
 * Score cards on the results screen (2026-11-29). Every number here is
 * MEASURED from his own answers or the skill gap — nothing is guessed:
 * role-skill readiness, STAR story score, filler words, answer length and
 * English-check items. Also "better than last time" against his previous
 * saved result.
 */
import type { PastResult } from "./liveInterviewApi";

export interface ScoreInput {
  skillGap: Array<{ status: string }>;
  answerFeedback?: Array<{ starScore: number }>;
  speech?: { fillerPer100Words: number; wordCount: number; avgWordsPerAnswer?: number; answerCount: number };
  englishCheck?: { items: unknown[]; checkedAnswers: number };
  mode?: string;
}

export interface ScoreCard {
  id: "readiness" | "star" | "fillers" | "length" | "english";
  label: string;
  value: string;
  /** 0–100 for the little bar; null = no bar. */
  percent: number | null;
  note: string;
}

/** Role skills you have / role skills needed, in %. Null when unknown. */
export function readinessOf(r: ScoreInput): number | null {
  const total = r.skillGap.length;
  if (total === 0) return null;
  return Math.round((r.skillGap.filter((x) => x.status !== "missing").length / total) * 100);
}

/** Build the cards. Friend chat has no interview scores. */
export function scoreCards(r: ScoreInput): ScoreCard[] {
  if (r.mode === "friend") return [];
  const cards: ScoreCard[] = [];
  const ready = readinessOf(r);
  if (ready !== null) {
    cards.push({ id: "readiness", label: "Role skills ready", value: `${ready}%`, percent: ready, note: "Skills for this role found on your CV or in your answers" });
  }
  const fb = r.answerFeedback ?? [];
  if (fb.length > 0) {
    const avg = fb.reduce((s, f) => s + f.starScore, 0) / fb.length;
    cards.push({
      id: "star",
      label: "Story answers (STAR)",
      value: `${avg.toFixed(1)} / 4`,
      percent: Math.round((avg / 4) * 100),
      note: "Situation, task, action, result — average per answer",
    });
  }
  const sp = r.speech;
  if (sp && sp.wordCount >= 20) {
    cards.push({
      id: "fillers",
      label: "Filler words",
      value: `${sp.fillerPer100Words} / 100 words`,
      // Fewer is better: 0 fillers = full bar, 10+ = empty.
      percent: Math.max(0, Math.round(100 - sp.fillerPer100Words * 10)),
      note: "um, uh, like, basically… (fewer is better)",
    });
    const avgWords = sp.avgWordsPerAnswer ?? (sp.answerCount > 0 ? Math.round(sp.wordCount / sp.answerCount) : 0);
    cards.push({ id: "length", label: "Words per answer", value: String(avgWords), percent: null, note: "About 40–120 words is a good spoken answer" });
  }
  if (r.englishCheck && r.englishCheck.checkedAnswers > 0) {
    const n = r.englishCheck.items.length;
    cards.push({ id: "english", label: "English check", value: n === 0 ? "No mistakes" : `${n} to fix`, percent: null, note: "From your own English answers" });
  }
  return cards;
}

/** His saved result just before this one (null when this is his first). */
export function previousResult(past: readonly PastResult[], currentSessionId: number | null): PastResult | null {
  const rows = [...past].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const idx = rows.findIndex((r) => r.sessionId === currentSessionId);
  if (idx >= 0) return rows.slice(idx + 1).find((r) => r.readiness !== null) ?? null;
  return rows.find((r) => r.readiness !== null) ?? null;
}

/** "Better than last time: +12%" — or null when there is nothing to compare. */
export function comparisonText(now: number | null, before: PastResult | null): string | null {
  if (now === null || !before || before.readiness === null) return null;
  const d = now - before.readiness;
  if (d > 0) return `Better than last time: +${d}% role skills ready`;
  if (d < 0) return `${d}% compared with last time — keep practising`;
  return "Same as last time";
}
