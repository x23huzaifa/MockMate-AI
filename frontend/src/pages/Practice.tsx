/**
 * Practice page (/practice, redesigned 2026-12-21).
 *
 * Sara's four main modes as cards at the top — Coaching Mode, Real
 * Interview, English Spoken and Communication, Friendly Talk — then
 * MockMate practice types, job-role practice and extra practice
 * below, as before. The job-ad form and "Sara replies in" selector
 * moved to the pre-interview setup page (/interview-setup): every
 * card opens that page first (mode heading, disclaimer, job form),
 * which then starts the Live Interview. Session counts come from
 * the user's real interview history — never invented.
 */
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { MAIN_MODES, PRACTICE_GROUPS, practicePathUrl } from "../lib/practicePaths";
import type { PracticePath } from "../lib/practicePaths";
import type { ProfileInterview } from "../components/DashboardRows";
import "./Profile.css";
import "./AppPages.css";

interface PracticeData {
  interviews: ProfileInterview[];
}

export default function Practice() {
  const [data, setData] = useState<PracticeData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api<PracticeData>("/api/v1/profile"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load your practice data.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** Real sessions already done for a card's role (0 when none). */
  function sessionsFor(role: string): number {
    if (!data || !role) return 0;
    return data.interviews.filter(
      (i) => i.role.trim().toLowerCase() === role.trim().toLowerCase()
    ).length;
  }

  function renderCard(path: PracticePath, eyebrow: string) {
    const done = sessionsFor(path.role);
    return (
      <article className="mm-dash-practice-card" key={path.id}>
        <span className="mm-dash-card-eyebrow">{eyebrow}</span>
        <h3>{path.title}</h3>
        <p>{path.text}</p>
        <div className="mm-path-meta">
          <span>{done === 0 ? "Not started" : `${done} session${done === 1 ? "" : "s"} done`}</span>
          <span>About {path.minutes} min</span>
        </div>
        <Link className="mm-dash-open-btn" to={practicePathUrl(path)}>
          Open
        </Link>
      </article>
    );
  }

  return (
    <div className="mm-profile">
      <div className="mm-dash-home">
        <div className="mm-page-head">
          <h1>Practise</h1>
          <p>
            Pick one of Sara's four modes, or a practice type below. You will see the session
            details and can add a job ad before the interview starts.
          </p>
          <Link
            className="mm-dash-job-btn"
            to="/interview-setup?mode=coach&title=Practise+for+a+specific+job&focus=Interview+for+this+specific+job"
          >
            + Practise for a specific job
          </Link>
        </div>

        {error && (
          <div role="alert" className="mm-alert mm-alert-error">
            {error}
          </div>
        )}

        <section aria-label="Sara's main modes">
          <div className="mm-page-section-head">
            <h2>Sara's main modes</h2>
            <p>MockMate's four main features — each with its own way of working.</p>
          </div>
          <div className="mm-dash-practice-grid">
            {MAIN_MODES.map((path) => renderCard(path, "Main mode"))}
          </div>
        </section>

        {PRACTICE_GROUPS.map((group) => (
          <section key={group.id} aria-label={group.title}>
            <div className="mm-page-section-head">
              <h2>{group.title}</h2>
              <p>{group.text}</p>
            </div>
            <div className="mm-dash-practice-grid">
              {group.paths.map((path) => renderCard(path, group.title))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
