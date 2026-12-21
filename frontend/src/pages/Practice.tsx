/**
 * Practice page (/practice, 2026-12-20).
 *
 * A job-ad box that builds an interview for a specific job, a
 * "Built from job ads" tab with the user's real saved jobs, and
 * grouped cards of MockMate's own practice types (Sara's modes,
 * CV-based interview, job-role and English practice).
 * Every card opens the real Live Interview with Sara (mode + role +
 * focus prefilled and saved with the session). Session counts come
 * from the user's real interview history — never invented.
 */
import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { PRACTICE_GROUPS, practicePathUrl } from "../lib/practicePaths";
import type { ProfileInterview, SavedJob } from "../components/DashboardRows";
import { fmtDate } from "../components/DashboardRows";
import "./Profile.css";
import "./AppPages.css";

interface PracticeData {
  profile: { mentorMode: string; mentorLanguage: string };
  interviews: ProfileInterview[];
  savedJobs: SavedJob[];
}

type Tab = "build" | "saved";

export default function Practice() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>("build");
  const [language, setLanguage] = useState("english");
  const [data, setData] = useState<PracticeData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [company, setCompany] = useState("");
  const [description, setDescription] = useState("");
  const [skills, setSkills] = useState("");

  const load = useCallback(async () => {
    try {
      const loaded = await api<PracticeData>("/api/v1/profile");
      setData(loaded);
      // Saved Sara language preference is the Practice page default
      // (coach / English when never saved; Mentor UI removed 2026-12-21).
      if (["english", "roman-urdu", "mix"].includes(loaded.profile?.mentorLanguage)) {
        setLanguage(loaded.profile.mentorLanguage);
      }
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

  function startJobInterview(job: SavedJob) {
    const params = new URLSearchParams();
    params.set("role", job.title.slice(0, 80));
    params.set(
      "mode",
      ["coach", "real", "teach", "friend"].includes(data?.profile?.mentorMode ?? "")
        ? (data?.profile?.mentorMode as string)
        : "coach"
    );
    params.set("job", String(job.id));
    params.set(
      "focus",
      language === "roman-urdu"
        ? "Interview for this specific job; reply in Roman Urdu"
        : language === "mix"
          ? "Interview for this specific job; mix English and Roman Urdu like me"
          : "Interview for this specific job"
    );
    navigate(`/live-interview?${params.toString()}`);
  }

  async function onBuild(e: FormEvent) {
    e.preventDefault();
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
      startJobInterview(created.jobProfile);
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

  return (
    <div className="mm-profile">
      <div className="mm-dash-home">
        <div className="mm-page-head">
          <h1>Practise</h1>
          <p>
            Build an interview from a job ad, or pick a practice path. Sara asks the questions,
            you answer out loud or by typing, and feedback lands in your History.
          </p>
        </div>

        {error && (
          <div role="alert" className="mm-alert mm-alert-error">
            {error}
          </div>
        )}
        {notice && (
          <div role="status" className="mm-alert mm-alert-ok">
            {notice}
          </div>
        )}

        <div className="mm-lang-row">
          <label htmlFor="practice-language">Sara replies in</label>
          <select
            id="practice-language"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
          >
            <option value="english">English</option>
            <option value="roman-urdu">Roman Urdu</option>
            <option value="mix">English + Roman Urdu mix</option>
          </select>
        </div>

        <section className="mm-dash-card" aria-label="Practise for a specific job">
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
            <form onSubmit={(e) => void onBuild(e)} noValidate>
              <div className="mm-jobad-grid">
                <div>
                  <label className="mm-label" htmlFor="jobad-title">
                    Job title
                  </label>
                  <input
                    id="jobad-title"
                    className="mm-input"
                    value={title}
                    maxLength={120}
                    placeholder="e.g. Frontend Developer"
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </div>
                <div>
                  <label className="mm-label" htmlFor="jobad-company">
                    Company (optional)
                  </label>
                  <input
                    id="jobad-company"
                    className="mm-input"
                    value={company}
                    maxLength={255}
                    placeholder="e.g. TechNova"
                    onChange={(e) => setCompany(e.target.value)}
                  />
                </div>
                <div className="mm-jobad-wide">
                  <label className="mm-label" htmlFor="jobad-description">
                    Paste the job ad
                  </label>
                  <textarea
                    id="jobad-description"
                    className="mm-input"
                    value={description}
                    maxLength={5000}
                    placeholder="Paste the job description here. Sara will ask questions from this ad and your CV together."
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </div>
                <div className="mm-jobad-wide">
                  <label className="mm-label" htmlFor="jobad-skills">
                    Required skills (optional, comma separated)
                  </label>
                  <input
                    id="jobad-skills"
                    className="mm-input"
                    value={skills}
                    placeholder="e.g. React, TypeScript, REST APIs"
                    onChange={(e) => setSkills(e.target.value)}
                  />
                </div>
              </div>
              <div className="mm-jobad-actions">
                <button
                  type="submit"
                  className="mm-btn"
                  disabled={busy !== null || title.trim().length === 0 || description.trim().length === 0}
                >
                  {busy === "build" ? "Building…" : "Build my interview"}
                </button>
                <span className="mm-jobad-note">
                  The job is saved under “Built from job ads” so you can practise it again.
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
                      onClick={() => startJobInterview(job)}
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

        {PRACTICE_GROUPS.map((group) => (
          <section key={group.id} aria-label={group.title}>
            <div className="mm-page-section-head">
              <h2>{group.title}</h2>
              <p>{group.text}</p>
            </div>
            <div className="mm-dash-practice-grid">
              {group.paths.map((path) => {
                const done = sessionsFor(path.role);
                return (
                  <article className="mm-dash-practice-card" key={path.id}>
                    <span className="mm-dash-card-eyebrow">{group.title}</span>
                    <h3>{path.title}</h3>
                    <p>{path.text}</p>
                    <div className="mm-path-meta">
                      <span>{done === 0 ? "Not started" : `${done} session${done === 1 ? "" : "s"} done`}</span>
                      <span>About {path.minutes} min</span>
                    </div>
                    <Link className="mm-dash-open-btn" to={practicePathUrl(path, language)}>
                      Open
                    </Link>
                  </article>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
