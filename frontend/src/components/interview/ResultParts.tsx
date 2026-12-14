/**
 * Results screen pieces (2026-11-29): the row of score cards, the
 * "better than last time" line, and a simple skeleton loader that is
 * shown while anything is loading (instead of a blank screen).
 */
import type { ScoreCard } from "../../lib/resultScores";

export function ScoreCards({ cards, comparison }: { cards: ScoreCard[]; comparison: string | null }) {
  if (cards.length === 0) return null;
  return (
    <div className="mm-scores-wrap">
      {comparison && (
        <p className="mm-compare" data-up={comparison.startsWith("Better") ? "yes" : "no"}>
          {comparison}
        </p>
      )}
      <div className="mm-scores" aria-label="Your scores">
        {cards.map((c) => (
          <article className="mm-score" key={c.id} data-id={c.id}>
            <span className="mm-score-label">{c.label}</span>
            <strong className="mm-score-value">{c.value}</strong>
            {c.percent !== null && (
              <span className="mm-score-bar" aria-hidden="true">
                <span style={{ width: `${c.percent}%` }} />
              </span>
            )}
            <small className="mm-score-note">{c.note}</small>
          </article>
        ))}
      </div>
    </div>
  );
}

/** Grey shimmering blocks in the shape of the content that is loading. */
export function Skeleton({ lines = 3, label = "Loading…" }: { lines?: number; label?: string }) {
  return (
    <div className="mm-skeleton" role="status" aria-label={label}>
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} className="mm-skel-line" style={{ width: `${92 - i * 14}%` }} />
      ))}
      <span className="mm-visually-hidden">{label}</span>
    </div>
  );
}
