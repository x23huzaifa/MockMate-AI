/**
 * Simple line chart of the readiness score over past interviews (inline
 * SVG, no chart library). Give it the list from listPastResults(). With
 * fewer than 2 scored interviews it shows a short message instead.
 */
import { useId } from "react";
import { buildProgressChart, pointsFromPastResults } from "../lib/progressChart";
import type { PastResult } from "../lib/liveInterviewApi";

export const EMPTY_PROGRESS_TEXT = "Do at least 2 interviews to see your progress";

export default function ProgressChart({ results }: { results: PastResult[] }) {
  const titleId = useId();
  const model = buildProgressChart(pointsFromPastResults(results));
  if (!model) {
    return <p className="mm-hint">{EMPTY_PROGRESS_TEXT}</p>;
  }
  const { width, height, points, polyline, yTicks, xLabels, first, last } = model;
  const summary = `Readiness went from ${first}% to ${last}% over ${points.length} interviews.`;
  return (
    <figure style={{ margin: 0, maxWidth: "100%" }}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        role="img"
        aria-labelledby={titleId}
        style={{ display: "block", maxWidth: 520, height: "auto", color: "var(--li-ink)" }}
      >
        <title id={titleId}>{summary}</title>
        {/* grid lines + Y labels */}
        {yTicks.map((t) => (
          <g key={t.label}>
            <line x1={xLabels[0].x} x2={xLabels[1].x} y1={t.y} y2={t.y} stroke="var(--li-line)" strokeWidth="1" />
            <text x={xLabels[0].x - 6} y={t.y + 4} textAnchor="end" fontSize="10" fill="var(--li-muted)">
              {t.label}
            </text>
          </g>
        ))}
        {/* the line itself */}
        <polyline points={polyline} fill="none" stroke="var(--mm-accent)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
        {points.map((p, i) => (
          <circle key={i} cx={p.x} cy={p.y} r="3.5" fill="var(--li-surface)" stroke="var(--mm-accent)" strokeWidth="2">
            <title>{`${p.label}: ${p.score}%`}</title>
          </circle>
        ))}
        {/* first and last date */}
        {xLabels.map((l, i) => (
          <text key={i} x={l.x} y={height - 8} textAnchor={i === 0 ? "start" : "end"} fontSize="10" fill="var(--li-muted)">
            {l.label}
          </text>
        ))}
      </svg>
      <figcaption className="mm-hint">{summary} Readiness = % of the role&apos;s skills on your CV or shown in the interview.</figcaption>
    </figure>
  );
}
