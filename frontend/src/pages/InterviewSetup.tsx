/**
 * Pre-interview setup page (/interview-setup, 2026-12-21).
 *
 * Practice cards land here first, like the reference site's start
 * screen: a heading saying what this interview is about, which job
 * and which of Sara's modes, a short disclaimer/requirements box,
 * then the job form (title, company, job ad, skills) and the
 * "Sara replies in" language choice that used to sit on the
 * Practice page. Starting saves the job (when an ad is pasted) and
 * opens the Live Interview with mode + role + focus + job ad, which
 * save with the session exactly as before (migration 0021).
 * "Built from job ads" — the user's real saved jobs — lives here
 * too, with restart and delete.
 */
import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { parseCoachMode, type CoachMode } from "../lib/interviewExtras";
import type { SavedJob } from "../components/DashboardRows";
import { fmtDate } from "../components/DashboardRows";
import SaveNotice from "../components/SaveNotice";
import "./Profile.css";
import "./AppPages.css";

const MODE_HEADINGS: Record<CoachMode, { label: string; about: string; note: string }> = {
  coach: {
    label: "Coaching Mode",
    about: "Sara interviews you from your CV and coaches you after every answer, in easy words.",
    note: "Hints and coaching are on: after each answer Sara tells you what was good and what to fix.",
  },
  real: {
    label: "Real Interview",
    about: "A real-interview simulation with Sara, plus an English check at the end.",
    note: "No hints during the interview, like the real thing. Your English mistakes are listed with corrections in the results.",
  },
  teach: {
    label: "English Spoken and Communication",
    about: "A special category to improve your spoken English for interviews.",
    note: "Sara teaches step by step, with model lines you can repeat and use in a real interview.",
  },
  friend: {
    label: "Friendly Talk",
    about: "A relaxed, friendly chat with Sara to build spoken English confidence.",
    note: "No scores and no pressure — gentle tips only, like talking with a friend.",
  },
};

interface SetupData {
  profile: { mentorLanguage: string };
  savedJobs: SavedJob[];
}

type Tab = "build" | "saved";

export default function InterviewSetup() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const mode = parseCoachMode(params.get("mode"));
  const heading = MODE_HEADINGS[mode];
  const cardTitle = (params.get("title") ?? "").slice(0, 80);
  const baseFocus = (params.get("focus") ?? "").slice(0, 120);

  const [tab, setTab] = useState<Tab>("build");
  const [language, setLanguage] = useState("english");
  const [data, setData] = useState<SetupData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [title, setTitle] = useState((params.get("role") ?? "").slice(0, 80));
  const [company, setCompany] = useState("");
  const [description, setDescription] = useState("");
  const [skills, setSkills] = useState("");

  const load = useCallback(async () => {
    try {
      const loaded = await api<SetupData>("/api/v1/profile");
      setData(loaded);
      if (["english", "roman-urdu", "mix"].includes(loaded.profile?.mentorLanguage)) {
        setLanguage(loaded.profile.mentorLanguage);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load your saved jobs.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function focusWithLanguage(fallback: string): string {
    const base = baseFocus || fallback;
    if (language === "roman-urdu") return `${base}; reply in Roman Urdu`;
    if (language === "mix") return `${base}; mix English and Roman Urdu like me`;
    return base;
  }

  function startInterview(job?: SavedJob) {
    const next = new URLSearchParams();
    next.set("mode", mode);
    const role = (job?.title ?? title).trim().slice(0, 80);
    if (role) next.set("role", role);
    if (job) next.set("job", String(job.id));
    next.set(
      "focus",
      focusWithLanguage(job ? "Interview for this specific job" : `${heading.label} practice`)
    );
    navigate(`/live-interview?${next.toString()}`);
  }

  async function onStart(e: FormEvent) {
    e.preventDefault();
    // No job ad pasted: start straight away with mode + role + focus.
    if (!title.trim() || !description.trim()) {
      startInterview();
      return;
    }
    setBusy("build");
    setError(null);
    setNotice(null);
    try {
      const created = await api<{ jobProfile: SavedJob }>("/api/v1/job-profiles", {
        method: "POST",
        body: JSON.stringify({
          title: title.trim(),
          company: company.trim() || null,
          description: description.trim() || null,
          requiredSkills: skills.split(",").map((s) => s.trim()).filter(Boolean),
        }),
      });
      startInterview(created.jobProfile);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save this job. Please try again.");
      setBusy(null);
    }
  }

  async function deleteJob(job: SavedJob) {
    setBusy(`del-${job.id}`);
    setError(null);
    try {
      await api(`/api/v1/job-profiles/${job.id}`, { method: "DELETE" });
      setNotice("Saved job deleted.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete this job.");
    } finally {
      setBusy(null);
    }
  }

  const hasJobAd = title.trim().length > 0 && description.trim().length > 0;

  return (
    <div className="mm-profile">
      <div className="mm-dash-home">
        <div className="mm-page-head">
          <Link className="mm-dash-text-link" to="/practice">
            ← Back to Practice
          </Link>
          <h1>{cardTitle || heading.label}</h1>
          <p>
            {heading.about}
            {title.trim() ? ` This session is for the ${title.trim()} job.` : ""} Mode:{" "}
            {heading.label}.
          </p>
        </div>

        {error && (
          <div role="alert" className="mm-alert mm-alert-error">
            {error}
          </div>
        )}
        {notice && <SaveNotice message={notice} onDismiss={() => setNotice(null)} />}

        <section className="mm-dash-card mm-setup-disclaimer" aria-label="Before you start">
          <h2>Before you start</h2>
          <ul>
            <li>{heading.note}</li>
            <li>
              Sara is MockMate's AI interviewer for practice — this is not a real employer and
              nothing is sent to any company.
            </li>
            <li>
              Keep your CV ready: Sara asks from your CV, and from the job ad below if you paste
              one.
            </li>
            <li>
              You can answer by speaking or by typing. A quiet place and a working microphone
              help, but typing always works.
            </li>
            <li>Your session, answers and feedback save to your History when you finish.</li>
          </ul>
        </section>

        <section className="mm-dash-card" aria-label="Interview details">
          <div className="mm-page-tabs" role="tablist" aria-label="Job interview">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "build"}
              className="mm-page-tab"
              onClick={() => setTab("build")}
            >
              Build from a job ad
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "saved"}
              className="mm-page-tab"
              onClick={() => setTab("saved")}
            >
              Built from job ads
              {data ? ` (${data.savedJobs.length})` : ""}
            </button>
          </div>

          {tab === "build" ? (
            <form onSubmit={(e) => void onStart(e)} noValidate>
              <div className="mm-jobad-grid">
                <div>
                  <label className="mm-label" htmlFor="setup-title">
                    Job title
                  </label>
                  <input
                    id="setup-title"
                    className="mm-input"
                    value={title}
                    maxLength={120}
                    placeholder="e.g. Frontend Developer"
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </div>
                <div>
                  <label className="mm-label" htmlFor="setup-company">
                    Company (optional)
                  </label>
                  <input
                    id="setup-company"
                    className="mm-input"
                    value={company}
                    maxLength={255}
                    placeholder="e.g. TechNova"
                    onChange={(e) => setCompany(e.target.value)}
                  />
                </div>
                <div className="mm-jobad-wide">
                  <label className="mm-label" htmlFor="setup-description">
                    Paste the job ad (optional)
                  </label>
                  <textarea
                    id="setup-description"
                    className="mm-input"
                    value={description}
                    maxLength={5000}
                    placeholder="Paste the job description here. Sara will ask questions from this ad and your CV together."
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </div>
                <div className="mm-jobad-wide">
                  <label className="mm-label" htmlFor="setup-skills">
                    Required skills (optional, comma separated)
                  </label>
                  <input
                    id="setup-skills"
                    className="mm-input"
                    value={skills}
                    placeholder="e.g. React, TypeScript, REST APIs"
                    onChange={(e) => setSkills(e.target.value)}
                  />
                </div>
              </div>

              <div className="mm-lang-row">
                <label htmlFor="setup-language">Sara replies in</label>
                <select
                  id="setup-language"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                >
                  <option value="english">English</option>
                  <option value="roman-urdu">Roman Urdu</option>
                  <option value="mix">English + Roman Urdu mix</option>
                </select>
              </div>

              <div className="mm-jobad-actions">
                <button type="submit" className="mm-btn" disabled={busy !== null}>
                  {busy === "build"
                    ? "Building…"
                    : hasJobAd
                      ? "Save job & start interview"
                      : "Start interview"}
                </button>
                <span className="mm-jobad-note">
                  {hasJobAd
                    ? "The job is saved under “Built from job ads” so you can practise it again."
                    : "No job ad? No problem — Sara will interview you from your CV in this mode."}
                </span>
              </div>
            </form>
          ) : !data ? (
            <p className="mm-profile-muted" style={{ marginTop: 18 }}>
              Loading your saved jobs…
            </p>
          ) : data.savedJobs.length === 0 ? (
            <div className="mm-dash-empty">
              <strong>No job interviews yet</strong>
              <p>Paste a job ad in the first tab and your built interviews will save here.</p>
              <button type="button" className="mm-dash-text-link" onClick={() => setTab("build")}>
                Build from a job ad →
              </button>
            </div>
          ) : (
            <ul className="mm-profile-list" style={{ marginTop: 18 }}>
              {data.savedJobs.map((job) => (
                <li className="mm-profile-row" key={job.id}>
                  <div className="mm-profile-row-main">
                    <strong>
                      {job.title}
                      {job.company ? ` · ${job.company}` : ""}
                    </strong>
                    <span>
                      Saved {fmtDate(job.createdAt)}
                      {job.matchPercent !== null ? ` · ${job.matchPercent}% CV match` : ""}
                      {job.requiredSkills.length > 0
                        ? ` · Skills: ${job.requiredSkills.slice(0, 6).join(", ")}`
                        : ""}
                    </span>
                  </div>
                  <div className="mm-profile-row-actions">
                    <button
                      type="button"
                      className="mm-profile-small-btn"
                      disabled={busy !== null}
                      onClick={() => startInterview(job)}
                    >
                      Start interview
                    </button>
                    <button
                      type="button"
                      className="mm-profile-small-btn is-danger"
                      disabled={busy !== null}
                      onClick={() => void deleteJob(job)}
                    >
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
