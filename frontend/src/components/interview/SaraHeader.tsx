/**
 * Sara's small header during the interview: a little orb, her name and
 * what she is doing right now (listening / speaking / thinking). The bars
 * move with the real audio level (CSS variable --level on .li-root); if
 * there is no level, a soft CSS pulse keeps it from looking frozen.
 */
export type SaraState = "idle" | "listening" | "thinking" | "speaking";

/** Words under her name — never blank. */
export function saraStateText(state: SaraState, note?: string | null): string {
  if (note) return note;
  if (state === "listening") return "Sara sun rahi hai — boliye…";
  if (state === "thinking") return "Sara soch rahi hai…";
  if (state === "speaking") return "Sara bol rahi hai";
  return "Ready";
}

export default function SaraHeader({ state, note }: { state: SaraState; note?: string | null }) {
  return (
    <div className="mm-sara" data-state={state}>
      <div className="mm-sara-orb" aria-hidden="true" />
      <div className="mm-sara-text">
        <strong>Sara</strong>
        <span className="mm-sara-state" role="status" aria-live="polite">
          {saraStateText(state, note)}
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
