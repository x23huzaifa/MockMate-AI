/**
 * Sara's small header during the interview: a little orb, her name and
 * her current state. Only two English statuses ever show under her name
 * (2026-12-21): "Listening" or "Speaking" — no Urdu line. The bars move
 * with the real audio level (CSS variable --level on .li-root); if there
 * is no level, a soft CSS pulse keeps it from looking frozen.
 */
export type SaraState = "idle" | "listening" | "thinking" | "speaking";

/** Words under her name — only ever "Listening" or "Speaking". */
export function saraStateText(state: SaraState): string {
  return state === "speaking" ? "Speaking" : "Listening";
}

export default function SaraHeader({ state }: { state: SaraState; note?: string | null }) {
  return (
    <div className="mm-sara" data-state={state}>
      <div className="mm-sara-orb" aria-hidden="true" />
      <div className="mm-sara-text">
        <strong>Sara</strong>
        <span className="mm-sara-state" role="status" aria-live="polite">
          {saraStateText(state)}
        </span>
      </div>
      <div className="mm-wave" aria-hidden="true">
        {[0.55, 0.9, 1, 0.8, 0.5].map((k, i) => (
          <span key={i} style={{ ["--k" as string]: k, animationDelay: `${i * 0.12}s` }} />
        ))}
      </div>
    </div>
  );
}
