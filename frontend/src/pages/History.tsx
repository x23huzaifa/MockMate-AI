/**
 * History page (/history, 2026-12-20) — replaces the old My Interviews
 * profile tab. Reference layout: filter pills (All / Completed /
 * Unfinished) over the session list. Real data only, from
 * GET /api/v1/profile; a completed session opens its saved report.
 */
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { InterviewRow } from "../components/DashboardRows";
import type { ProfileInterview } from "../components/DashboardRows";
import "./Profile.css";
import "./AppPages.css";

type Filter = "all" | "completed" | "unfinished";

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: "all", label: "All" },
  { id: "completed", label: "Completed" },
  { id: "unfinished", label: "Unfinished" },
];

export default function History() {
  const [interviews, setInterviews] = useState<ProfileInterview[] | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const data = await api<{ interviews: ProfileInterview[] }>("/api/v1/profile");
      setInterviews(data.interviews);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load your history.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const counts = {
    all: interviews?.length ?? 0,
    completed: interviews?.filter((i) => i.status === "completed").length ?? 0,
    unfinished: interviews?.filter((i) => i.status !== "completed").length ?? 0,
  };
  const shown =
    interviews?.filter((i) =>
      filter === "all"
        ? true
        : filter === "completed"
          ? i.status === "completed"
          : i.status !== "completed"
    ) ?? [];

  return (
    <div className="mm-profile">
      <div className="mm-dash-home">
        <div className="mm-page-head">
          <h1>History</h1>
          <p>
            Every mock interview you have done, newest first. Open a completed session to see
            its feedback and score again.
          </p>
        </div>

        {error && (
          <div role="alert" className="mm-alert mm-alert-error">
            {error}{" "}
            <button type="button" className="mm-text-link" onClick={() => void load()}>
              Try again
            </button>
          </div>
        )}

        <div className="mm-page-tabs" role="tablist" aria-label="History filter">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              className="mm-page-tab"
              onClick={() => setFilter(f.id)}
            >
              {f.label} ({counts[f.id]})
            </button>
          ))}
        </div>

        <section className="mm-dash-card" aria-label="Past sessions">
          {interviews === null && !error ? (
            <p className="mm-profile-muted">Loading your sessions…</p>
          ) : shown.length === 0 ? (
            <div className="mm-dash-empty" style={{ marginTop: 0 }}>
              <strong>
                {filter === "all"
                  ? "No sessions yet"
                  : filter === "completed"
                    ? "No completed sessions yet"
                    : "No unfinished sessions"}
              </strong>
              <p>
                {filter === "all"
                  ? "Your scores and feedback will show up here after your first session."
                  : "Try another filter, or start a new practice session."}
              </p>
              <Link className="mm-dash-text-link" to="/practice">
                Find a session →
              </Link>
            </div>
          ) : (
            <ul className="mm-profile-list">
              {shown.map((interview) => (
                <InterviewRow key={interview.key} interview={interview} />
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
