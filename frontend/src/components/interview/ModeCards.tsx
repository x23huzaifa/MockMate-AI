/**
 * The 4 mode cards on the start screen (Coach / Real / English Spoken)
 * and the job role box. Used by LiveInterview.tsx before an interview.
 * Coach mode is the default and is highlighted.
 */
import { COACH_MODES, ROLE_MAX_LENGTH, type CoachMode } from "../../lib/interviewExtras";

/** Small line icons for each mode (inline SVG, theme colour). */
export function ModeIcon({ id }: { id: CoachMode }) {
  const common = { width: 24, height: 24, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  if (id === "real" || id === "job")
    return (
      <svg {...common}>
        <rect x="3" y="7" width="18" height="13" rx="2" />
        <path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" />
      </svg>
    );
  if (id === "teach")
    return (
      <svg {...common}>
        <path d="M2 9l10-5 10 5-10 5z" />
        <path d="M6 11v5c3 2 9 2 12 0v-5" />
      </svg>
    );
  if (id === "friend")
    return (
      <svg {...common}>
        <path d="M4 5h16v10H8l-4 4z" />
        <path d="M8 9h8M8 12h5" />
      </svg>
    );
  return (
    <svg {...common}>
      <path d="M12 3l2.5 5 5.5.8-4 3.9.9 5.5L12 15.6 7.1 18.2 8 12.7 4 8.8l5.5-.8z" />
    </svg>
  );
}

export function ModeCards({ value, onChange, disabled }: { value: CoachMode; onChange: (m: CoachMode) => void; disabled?: boolean }) {
  return (
    <div className="mm-mode-cards" role="radiogroup" aria-label="Interview style">
      {COACH_MODES.map((m) => (
        <button
          key={m.id}
          type="button"
          role="radio"
          aria-checked={value === m.id}
          className="mm-mode-card"
          disabled={disabled}
          onClick={() => onChange(m.id)}
        >
          <span className="mm-mode-icon">
            <ModeIcon id={m.id} />
          </span>
          <span className="mm-mode-title">
            {m.short}
            {m.id === "coach" && <span className="mm-mode-default">Default</span>}
          </span>
          <span className="mm-mode-line">{m.hint}</span>
        </button>
      ))}
    </div>
  );
}

/** Job role box with tap-to-fill suggestions (from his CV + common roles). */
export function RolePicker({
  value,
  onChange,
  suggestions,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  suggestions: readonly string[];
  disabled?: boolean;
}) {
  return (
    <div className="mm-role">
      <label className="mm-role-label" htmlFor="mm-role-input">
        Job role you are practising for <span>(optional)</span>
      </label>
      <input
        id="mm-role-input"
        className="mm-role-input"
        value={value}
        maxLength={ROLE_MAX_LENGTH}
        placeholder="e.g. Frontend Developer"
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
      {suggestions.length > 0 && (
        <div className="mm-role-chips" aria-label="Suggested roles">
          {suggestions.map((r) => (
            <button
              type="button"
              key={r}
              className="mm-role-chip"
              aria-pressed={value.trim().toLowerCase() === r.toLowerCase()}
              disabled={disabled}
              onClick={() => onChange(r)}
            >
              {r}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
