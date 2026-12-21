/**
 * The card stack next to the interview chat (desktop) or in the
 * "Tips & info" drawer (phone). Shows the session details, Sara's latest
 * tip, which CV skills he has talked about, quick phrases and mic status.
 */
import type { ChatLine } from "../../lib/liveInterview";
import { COACH_MODES, coachModeLabel, type CoachMode } from "../../lib/interviewExtras";
import { QUICK_PHRASES, latestTip, questionCount, skillsTalkedAbout, tipPlaceholder } from "../../lib/interviewSidebar";

interface Props {
  coachMode: CoachMode;
  targetRole: string;
  clock: string;
  chat: readonly ChatLine[];
  cvSkills: readonly string[];
  /** Plain words, e.g. "Mic on", "Mic muted", "Text only — no mic". */
  micStatus: string;
  online: boolean;
  onEnd: () => void;
  /** Null hides the quick phrases (voice-only mode has no chat box). */
  onPhrase: ((phrase: string) => void) | null;
}

export default function InterviewSidebar(p: Props) {
  const mode = COACH_MODES.find((m) => m.id === p.coachMode);
  const tip = latestTip(p.chat, p.coachMode);
  const talked = skillsTalkedAbout(p.cvSkills, p.chat);
  const isFriend = p.coachMode === "friend";

  return (
    <div className="mm-side">
      <section className="mm-side-card" aria-label="Session">
        <div className="mm-side-row">
          <span className="mm-badge">{mode?.short ?? coachModeLabel(p.coachMode) ?? "Coach mode"}</span>
          <span className="mm-side-clock" aria-label="Call time">{p.clock}</span>
        </div>
        {!isFriend && <p className="mm-side-role">{p.targetRole || "General interview (no role picked)"}</p>}
        <p className="mm-side-muted">
          {isFriend ? "Friendly Talk" : p.coachMode === "teach" ? "English practice" : `${questionCount(p.chat)} question${questionCount(p.chat) === 1 ? "" : "s"} so far`}
        </p>
        <button type="button" className="mm-btn mm-side-end" onClick={p.onEnd}>
          {isFriend || p.coachMode === "teach" ? "End session" : "End interview"}
        </button>
      </section>

      <section className="mm-side-card" aria-label="Live tip">
        <h3 className="mm-side-title">{p.coachMode === "real" ? "Tips" : "Live tip"}</h3>
        <p className={tip ? "mm-side-tip" : "mm-side-muted"}>{tip ?? tipPlaceholder(p.coachMode)}</p>
      </section>

      {!isFriend && p.cvSkills.length > 0 && (
        <section className="mm-side-card" aria-label="Your CV skills">
          <h3 className="mm-side-title">
            Your CV skills <span className="mm-side-count">{talked.size}/{p.cvSkills.length}</span>
          </h3>
          <ul className="mm-skill-list">
            {p.cvSkills.slice(0, 16).map((s) => (
              <li key={s} data-done={talked.has(s) ? "yes" : "no"}>
                <span aria-hidden="true">{talked.has(s) ? "✓" : "○"}</span> {s}
                <span className="mm-visually-hidden">{talked.has(s) ? " — talked about" : " — not yet"}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {p.onPhrase && (
        <section className="mm-side-card" aria-label="Quick phrases">
          <h3 className="mm-side-title">Quick phrases</h3>
          <div className="mm-phrases">
            {QUICK_PHRASES.map((q) => (
              <button type="button" key={q} className="mm-phrase" onClick={() => p.onPhrase?.(q)}>
                {q}
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="mm-side-card mm-side-status" aria-label="Status">
        <span data-ok={p.online ? "yes" : "no"}>{p.online ? "Internet: connected" : "Internet: offline"}</span>
        <span>{p.micStatus}</span>
      </section>
    </div>
  );
}
