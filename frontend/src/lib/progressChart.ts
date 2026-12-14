/**
 * Maths for the progress chart: turns saved interview results into the
 * x/y points of an SVG line. The score is the real "readiness" number
 * from "Past interviews" (% of the role's skills on the CV or shown in
 * the interview, 0–100). Fewer than 2 real scores = no chart.
 */
import type { PastResult } from "./liveInterviewApi";

export interface ScorePoint {
  /** ISO date string. */
  date: string;
  /** 0–100, or null when that result has no score (skipped). */
  score: number | null;
}

export interface ChartPoint {
  x: number;
  y: number;
  score: number;
  label: string;
}

export interface ChartModel {
  width: number;
  height: number;
  points: ChartPoint[];
  /** "x1,y1 x2,y2 ..." for <polyline points>. */
  polyline: string;
  /** Y-axis grid lines: 0, 50, 100. */
  yTicks: Array<{ y: number; label: string }>;
  /** First and last date under the X axis. */
  xLabels: Array<{ x: number; label: string }>;
  first: number;
  last: number;
}

/** Space around the plot for the axis labels. */
export const CHART_PAD = { left: 34, right: 12, top: 12, bottom: 26 };

/** Short date like "29 Nov" (no year, keeps the axis small). */
export function shortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

/** Past interviews → chart input: oldest first, only rows with a real score. */
export function pointsFromPastResults(rows: PastResult[]): ScorePoint[] {
  return rows
    .filter((r) => typeof r.readiness === "number")
    .map((r) => ({ date: r.createdAt, score: r.readiness }))
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
}

/**
 * Build the chart. Scores are clamped to 0–100. Returns null when fewer
 * than 2 real scores exist (the component then shows the empty message).
 */
export function buildProgressChart(data: ScorePoint[], width = 320, height = 160): ChartModel | null {
  const clean = data
    .filter((p): p is { date: string; score: number } => typeof p.score === "number" && Number.isFinite(p.score))
    .map((p) => ({ date: p.date, score: Math.max(0, Math.min(100, Math.round(p.score))) }));
  if (clean.length < 2) return null;

  const plotW = width - CHART_PAD.left - CHART_PAD.right;
  const plotH = height - CHART_PAD.top - CHART_PAD.bottom;
  const yOf = (score: number) => +(CHART_PAD.top + plotH * (1 - score / 100)).toFixed(1);
  const step = plotW / (clean.length - 1);

  const points = clean.map((p, i) => ({
    x: +(CHART_PAD.left + i * step).toFixed(1),
    y: yOf(p.score),
    score: p.score,
    label: shortDate(p.date),
  }));

  return {
    width,
    height,
    points,
    polyline: points.map((p) => `${p.x},${p.y}`).join(" "),
    yTicks: [0, 50, 100].map((v) => ({ y: yOf(v), label: String(v) })),
    xLabels: [
      { x: points[0].x, label: points[0].label },
      { x: points[points.length - 1].x, label: points[points.length - 1].label },
    ],
    first: points[0].score,
    last: points[points.length - 1].score,
  };
}
