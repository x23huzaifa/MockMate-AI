/**
 * The card stack next to the interview chat (desktop) or in the
 * "Tips & info" drawer (phone).
 *
 * Order (2026-12-21, Huzaifa's spec — important things on top):
 *   1. Session: current question, mode, questions count, timer,
 *      End Interview button.
 *   2. Skills: the skills filled in the setup form PLUS every skill
 *      extracted from the CV (de-duplicated, real data only).
 *   3. Quick Fix: tap-to-insert phrases for the chat box.
 *   4. Live / Tips at the very bottom: how it works, the mode
 *      description (already explained on the confirmation page, so it
 *      does not belong on top), Sara's latest tip, mic/internet status.
 */
import type { ChatLine } from "../../lib/liveInterview";
import { COACH_MODES, coachModeLabel, type CoachMode } from "../../lib/interviewExtras";
import {
  QUICK_PHRASES,
  currentQuestion,
  latestTip,
  mergeSkills,
  modeDescription,
  questionCount,
  skillsTalkedAbout,
  tipPlaceholder,
} from "../../lib/interviewSidebar";

interface Props {
  coachMode: CoachMode;
  targetRole: string;
  clock: string;
  chat: readonly ChatLine[];
  cvSkills: readonly string[];
  /** Skills the user filled in the setup form (2026-12-21). */
  setupSkills?: readonly string[];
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
  const skills = mergeSkills(p.setupSkills ?? [], p.cvSkills);
  const talked = skillsTalkedAbout(
    skills.map((s) => s.skill),
    p.chat
  );
  const isFriend = p.coachMode === "friend";
  const question = currentQuestion(p.chat);
  const count = questionCount(p.chat);

  return (
    <div className="mm-side">
      <section className="mm-side-card" aria-label="Session">
        <p className="mm-side-label">Current question</p>
        <p className="mm-side-question">{question ?? "Sara will ask the first question in a moment…"}</p>
        <div className="mm-side-row">
          <span className="mm-badge">{mode?.short ?? coachModeLabel(p.coachMode) ?? "Coach mode"}</span>
          <span className="mm-side-clock" aria-label="Call time">{p.clock}</span>
        </div>
        {!isFriend && <p className="mm-side-role">{p.targetRole || "General interview (no role picked)"}</p>}
        <p className="mm-side-muted">
          {isFriend
            ? "Friendly Talk"
            : p.coachMode === "teach"
              ? "English practice"
              : `${count} question${count === 1 ? "" : "s"} so far`}
        </p>
        <button type="button" className="mm-btn mm-side-end" onClick={p.onEnd}>
          {isFriend || p.coachMode === "teach" ? "End session" : "End interview"}
        </button>
      </section>

      <section className="mm-side-card" aria-label="Your skills">
        <h3 className="mm-side-title">
          Your skills{" "}
          {skills.length > 0 && (
            <span className="mm-side-count">
              {talked.size}/{skills.length}
            </span>
          )}
        </h3>
        {skills.length === 0 ? (
          <p className="mm-side-muted">No skills yet — add skills in the setup form or upload a CV with skills.</p>
        ) : (
          <ul className="mm-skill-list">
            {skills.map(({ skill, source }) => (
              <li key={skill} data-done={talked.has(skill) ? "yes" : "no"}>
                <span aria-hidden="true">{talked.has(skill) ? "✓" : "○"}</span> {skill}{" "}
                <span className="mm-skill-source">{source === "form" ? "form" : "CV"}</span>
                <span className="mm-visually-hidden">
                  {talked.has(skill) ? " — talked about" : " — not yet"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {p.onPhrase && (
        <section className="mm-side-card" aria-label="Quick fix">
          <h3 className="mm-side-title">Quick fix</h3>
          <div className="mm-phrases">
            {QUICK_PHRASES.map((q) => (
              <button type="button" key={q} className="mm-phrase" onClick={() => p.onPhrase?.(q)}>
                {q}
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="mm-side-card" aria-label="Live tips">
        <h3 className="mm-side-title">{p.coachMode === "real" || p.coachMode === "job" ? "Tips" : "Live tip"}</h3>
        <p className="mm-side-muted">
          Sara asks a question, you answer, then she gives feedback on how the answer should be.
        </p>
        <p className="mm-side-muted">{modeDescription(p.coachMode)}</p>
        <p className={tip ? "mm-side-tip" : "mm-side-muted"}>{tip ?? tipPlaceholder(p.coachMode)}</p>
        <div className="mm-side-status">
          <span data-ok={p.online ? "yes" : "no"}>{p.online ? "Internet: connected" : "Internet: offline"}</span>
          <span>{p.micStatus}</span>
        </div>
      </section>
    </div>
  );
}
