/**
 * Profile dashboard (/profile, 2026-12-15).
 *
 * Login lands here. Everything shown comes from GET /api/v1/profile,
 * which aggregates the user's real rows (live interviews + results,
 * uploaded CVs, CV Builder documents, saved practice jobs, saved profile
 * details). Empty histories show empty states — never sample numbers.
 * Tabs: Overview, My Interviews, My CVs, Saved Jobs, Profile Settings
 * (desktop sidebar, mobile horizontal scroll). The Settings tab embeds
 * the existing Settings page (change password / delete account) under
 * the profile-details form, so /settings keeps working too.
 */
import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { importToCvBuilder } from "../lib/liveInterviewApi";
import ConfirmModal from "../components/ConfirmModal";
import TextField from "../components/TextField";
import { useTheme } from "./theme";
import Settings from "./Settings";
import "./Profile.css";

type Tab = "overview" | "interviews" | "cvs" | "jobs" | "settings";

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "interviews", label: "My Interviews" },
  { id: "cvs", label: "My CVs" },
  { id: "jobs", label: "Saved Jobs" },
  { id: "settings", label: "Profile Settings" },
];

interface ProfileDetails {
  id: number;
  name: string;
  firstName: string;
  lastName: string;
  email: string;
  role: string;
  memberSince: string | null;
  phone: string;
  city: string;
  education: string;
  experienceLevel: string;
  targetRole: string;
  displayTargetRole: string;
  skills: string[];
  linkedinUrl: string;
  githubUrl: string;
  portfolioUrl: string;
  notificationsEnabled: boolean;
  defaultCvId: number | null;
}

interface ProfileInterview {
  key: string;
  source: "live" | "text";
  sessionId: number;
  resultId: number | null;
  role: string;
  date: string | null;
  inputMode: "voice" | "text" | "both" | null;
  coachMode: string | null;
  score: number | null;
  status: "completed" | "in-progress";
  answerCount: number | null;
}

interface UploadedCv {
  id: number;
  filename: string;
  status: string;
  fileSize: number;
  createdAt: string | null;
  isDefault: boolean;
  skills: string[];
}

interface BuilderCv {
  id: number;
  title: string;
  template: string;
  targetRole: string;
  createdAt: string | null;
  updatedAt: string | null;
}

interface SavedJob {
  id: number;
  title: string;
  company: string;
  description: string;
  requiredSkills: string[];
  matchPercent: number | null;
  createdAt: string | null;
}

interface Dashboard {
  profile: ProfileDetails;
  stats: {
    totalInterviews: number;
    completedInterviews: number;
    averageScore: number | null;
    bestScore: number | null;
    totalCvs: number;
    lastPracticeDate: string | null;
  };
  interviews: ProfileInterview[];
  uploadedCvs: UploadedCv[];
  builderCvs: BuilderCv[];
  savedJobs: SavedJob[];
  progress: {
    points: Array<{ date: string; score: number; role: string }>;
    strongSkills: string[];
    improveSkills: string[];
  };
}

function formFromProfile(p: ProfileDetails) {
  return {
    firstName: p.firstName,
    lastName: p.lastName,
    phone: p.phone,
    city: p.city,
    education: p.education,
    experienceLevel: p.experienceLevel,
    targetRole: p.targetRole,
    skills: p.skills.join(", "),
    linkedinUrl: p.linkedinUrl,
    githubUrl: p.githubUrl,
    portfolioUrl: p.portfolioUrl,
  };
}

function fmtDate(value: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "M";
  return (parts[0][0] + (parts[1]?.[0] ?? "")).toUpperCase();
}

function inputModeLabel(mode: ProfileInterview["inputMode"]): string {
  if (mode === "voice") return "Voice";
  if (mode === "text") return "Text";
  if (mode === "both") return "Voice + chat";
  return "Mode not recorded";
}

function errorText(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export default function Profile() {
  const { user, logout, refresh } = useAuth();
  const { theme, setTheme } = useTheme();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tabParam = params.get("tab");
  const tab: Tab = TABS.some((t) => t.id === tabParam) ? (tabParam as Tab) : "overview";

  const [data, setData] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{
    title: string;
    message: string;
    action: () => Promise<void>;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api<Dashboard>("/api/v1/profile"));
    } catch (err) {
      setError(errorText(err, "Could not load your profile."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function goTab(next: Tab) {
    setParams(next === "overview" ? {} : { tab: next });
  }

  async function run(key: string, action: () => Promise<void>, ok?: string) {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      await action();
      if (ok) setNotice(ok);
    } catch (err) {
      setError(errorText(err, "Something went wrong. Please try again."));
    } finally {
      setBusy(null);
    }
  }

  const profile = data?.profile;
  const displayName = profile?.name || user?.name || "Your profile";

  return (
    <div className="mm-profile">
      <div className="mm-profile-layout">
        <nav className="mm-profile-tabs" role="tablist" aria-label="Profile sections">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className="mm-profile-tab"
              onClick={() => goTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </nav>

        <div className="mm-profile-main">
          {error && (
            <div role="alert" className="mm-alert mm-alert-error">
              {error}{" "}
              <button type="button" className="mm-text-link" onClick={() => void load()}>
                Try again
              </button>
            </div>
          )}
          {notice && (
            <div role="status" className="mm-alert mm-alert-ok">
              {notice}
            </div>
          )}

          {loading && !data ? (
            <section className="mm-card mm-profile-card">
              <p className="mm-profile-muted">Loading your profile…</p>
            </section>
          ) : !data || !profile ? (
            <section className="mm-card mm-profile-card">
              <h2>Profile unavailable</h2>
              <p className="mm-profile-muted">
                We could not load your profile just now. If this keeps happening after an
                update, the database migration may still need to run on this computer.
              </p>
            </section>
          ) : (
            <>
              {tab === "overview" && (
                <Overview
                  data={data}
                  displayName={displayName}
                  onEdit={() => goTab("settings")}
                  onTab={goTab}
                />
              )}
              {tab === "interviews" && <Interviews data={data} />}
              {tab === "cvs" && (
                <Cvs
                  data={data}
                  busy={busy}
                  run={run}
                  setData={setData}
                  askConfirm={setConfirm}
                  navigate={navigate}
                />
              )}
              {tab === "jobs" && (
                <Jobs data={data} busy={busy} run={run} load={load} askConfirm={setConfirm} />
              )}
              {tab === "settings" && (
                <ProfileSettings
                  data={data}
                  busy={busy}
                  run={run}
                  setData={setData}
                  refreshAuth={refresh}
                  theme={theme}
                  setTheme={setTheme}
                  onLogout={async () => {
                    // logout() itself lands on "/" (see lib/auth.tsx).
                    await logout();
                  }}
                />
              )}
            </>
          )}
        </div>
      </div>

      <ConfirmModal
        open={confirm !== null}
        title={confirm?.title ?? ""}
        message={confirm?.message ?? ""}
        confirmLabel="Yes, delete"
        cancelLabel="Cancel"
        onConfirm={() => {
          const action = confirm?.action;
          setConfirm(null);
          if (action) void action();
        }}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}

function InterviewRow({ interview }: { interview: ProfileInterview }) {
  return (
    <li className="mm-profile-row">
      <div className="mm-profile-row-main">
        <strong>{interview.role}</strong>
        <span>
          {fmtDate(interview.date)} · {inputModeLabel(interview.inputMode)}
          {interview.coachMode ? ` · ${interview.coachMode} mode` : ""}
          {interview.answerCount !== null ? ` · ${interview.answerCount} answers` : ""} ·{" "}
          {interview.status === "completed" ? "Completed" : "In progress"}
        </span>
      </div>
      <div className="mm-profile-score" aria-label={interview.score !== null ? `Score ${interview.score} percent` : "No score yet"}>
        {interview.score !== null ? `${interview.score}%` : "—"}
        <small>readiness</small>
      </div>
      <div className="mm-profile-row-actions">
        {interview.resultId !== null && (
          <Link className="mm-profile-small-btn" to={`/live-interview?result=${interview.resultId}`}>
            View Report
          </Link>
        )}
        <Link
          className="mm-profile-small-btn"
          to={`/live-interview?role=${encodeURIComponent(interview.role)}`}
        >
          Practice Again
        </Link>
      </div>
    </li>
  );
}

function Overview({
  data,
  displayName,
  onEdit,
  onTab,
}: {
  data: Dashboard;
  displayName: string;
  onEdit: () => void;
  onTab: (tab: Tab) => void;
}) {
  const { profile, stats } = data;
  const recent = data.interviews.slice(0, 5);
  return (
    <>
      <section className="mm-card mm-profile-card">
        <div className="mm-profile-head">
          <span className="mm-profile-avatar" aria-hidden="true">
            {initials(displayName)}
          </span>
          <div className="mm-profile-head-text">
            <h1>{displayName}</h1>
            <p>{profile.email}</p>
            <p>
              {profile.displayTargetRole
                ? `Target role: ${profile.displayTargetRole}`
                : "Add your target role in Profile Settings."}
              {profile.memberSince ? ` · Member since ${fmtDate(profile.memberSince)}` : ""}
            </p>
          </div>
          <button type="button" className="mm-profile-small-btn" onClick={onEdit}>
            Edit Profile
          </button>
        </div>
        <div className="mm-profile-actions" style={{ marginTop: 20 }}>
          <Link className="mm-btn" to="/live-interview">
            Start Live Interview
          </Link>
          <Link className="mm-btn mm-btn-ghost" to="/cv-builder">
            Build / Update CV
          </Link>
          <button type="button" className="mm-btn mm-btn-ghost" onClick={() => onTab("jobs")}>
            Practice for a Job
          </button>
        </div>
      </section>

      <section className="mm-profile-stats" aria-label="Your practice summary">
        <div className="mm-profile-stat">
          <strong>{stats.totalInterviews}</strong>
          <span>Total interviews ({stats.completedInterviews} completed)</span>
        </div>
        <div className="mm-profile-stat">
          <strong>{stats.averageScore !== null ? `${stats.averageScore}%` : "—"}</strong>
          <span>Average readiness score</span>
        </div>
        <div className="mm-profile-stat">
          <strong>{stats.bestScore !== null ? `${stats.bestScore}%` : "—"}</strong>
          <span>Best readiness score</span>
        </div>
        <div className="mm-profile-stat">
          <strong>{stats.totalCvs}</strong>
          <span>CVs saved</span>
        </div>
        <div className="mm-profile-stat">
          <strong style={{ fontSize: 20, paddingTop: 6 }}>{fmtDate(stats.lastPracticeDate)}</strong>
          <span>Last practice</span>
        </div>
      </section>

      <section className="mm-card mm-profile-card">
        <h2>Recent interviews</h2>
        {recent.length === 0 ? (
          <div className="mm-profile-empty">
            <p>Abhi koi interview nahi hai. Your first practice will appear here.</p>
            <Link className="mm-btn" to="/live-interview">
              Start Interview
            </Link>
          </div>
        ) : (
          <ul className="mm-profile-list">
            {recent.map((i) => (
              <InterviewRow key={i.key} interview={i} />
            ))}
          </ul>
        )}
      </section>

      <section className="mm-card mm-profile-card">
        <h2>Progress &amp; skills</h2>
        {data.progress.points.length === 0 ? (
          <p className="mm-profile-muted">
            Complete an interview to see your readiness progress and skill feedback here.
          </p>
        ) : (
          <>
            <div className="mm-profile-chart" aria-label="Readiness score over recent interviews">
              {data.progress.points.map((p, idx) => (
                <div className="mm-profile-bar" key={`${p.date}-${idx}`} title={`${p.role}: ${p.score}%`}>
                  <span>{p.score}%</span>
                  <i style={{ height: Math.max(8, Math.round(p.score * 0.85)) }} />
                  <span>{fmtDate(p.date)}</span>
                </div>
              ))}
            </div>
            <p className="mm-profile-muted">
              Readiness = % of the role&apos;s skills on your CV or shown in the interview.
            </p>
          </>
        )}
        {data.progress.strongSkills.length > 0 && (
          <>
            <h3>Strong skills</h3>
            <div className="mm-profile-chips">
              {data.progress.strongSkills.map((s) => (
                <span className="mm-profile-badge" key={s}>{s}</span>
              ))}
            </div>
          </>
        )}
        {data.progress.improveSkills.length > 0 && (
          <>
            <h3>Improve next</h3>
            <div className="mm-profile-chips">
              {data.progress.improveSkills.map((s) => (
                <span className="mm-profile-badge" key={s}>{s}</span>
              ))}
            </div>
          </>
        )}
      </section>

      <section className="mm-card mm-profile-card">
        <h2>My CVs</h2>
        <p className="mm-profile-muted">
          {data.uploadedCvs.length} uploaded · {data.builderCvs.length} built with CV Builder
          {profile.defaultCvId ? " · a default CV is selected" : ""}
        </p>
        {stats.totalCvs === 0 ? (
          <div className="mm-profile-empty">
            <p>Abhi koi CV save nahi hai.</p>
            <Link className="mm-btn" to="/live-interview?step=upload">
              Upload CV
            </Link>{" "}
            <Link className="mm-btn mm-btn-ghost" to="/cv-builder">
              Build CV
            </Link>
          </div>
        ) : (
          <div className="mm-profile-actions" style={{ marginTop: 14 }}>
            <button type="button" className="mm-btn mm-btn-ghost" onClick={() => onTab("cvs")}>
              View My CVs
            </button>
          </div>
        )}
      </section>
    </>
  );
}

function Interviews({ data }: { data: Dashboard }) {
  return (
    <section className="mm-card mm-profile-card">
      <h2>My Interviews</h2>
      <p className="mm-profile-muted">
        Your live and text mock interviews, newest first. Scores are readiness percentages from
        your saved reports.
      </p>
      {data.interviews.length === 0 ? (
        <div className="mm-profile-empty">
          <p>Abhi koi interview nahi hai.</p>
          <Link className="mm-btn" to="/live-interview">
            Start Interview
          </Link>
        </div>
      ) : (
        <ul className="mm-profile-list">
          {data.interviews.map((i) => (
            <InterviewRow key={i.key} interview={i} />
          ))}
        </ul>
      )}
    </section>
  );
}

type RunFn = (key: string, action: () => Promise<void>, ok?: string) => Promise<void>;
type ConfirmAsk = (c: { title: string; message: string; action: () => Promise<void> } | null) => void;

function Cvs({
  data,
  busy,
  run,
  setData,
  askConfirm,
  navigate,
}: {
  data: Dashboard;
  busy: string | null;
  run: RunFn;
  setData: (d: Dashboard) => void;
  askConfirm: ConfirmAsk;
  navigate: ReturnType<typeof useNavigate>;
}) {
  return (
    <>
      <section className="mm-card mm-profile-card">
        <h2>Uploaded CVs</h2>
        <p className="mm-profile-muted">
          CVs you uploaded for interviews. Your default CV is the one marked below.
        </p>
        {data.uploadedCvs.length === 0 ? (
          <div className="mm-profile-empty">
            <p>Abhi koi uploaded CV nahi hai.</p>
            <Link className="mm-btn" to="/live-interview?step=upload">
              Upload CV
            </Link>
          </div>
        ) : (
          <ul className="mm-profile-list">
            {data.uploadedCvs.map((cv) => (
              <li className="mm-profile-row" key={cv.id}>
                <div className="mm-profile-row-main">
                  <strong>
                    {cv.filename}{" "}
                    {cv.isDefault && <span className="mm-profile-badge">Default</span>}
                  </strong>
                  <span>
                    Uploaded {fmtDate(cv.createdAt)} · {cv.status} ·{" "}
                    {Math.max(1, Math.round(cv.fileSize / 1024))} KB
                    {cv.skills.length > 0 ? ` · Skills: ${cv.skills.slice(0, 6).join(", ")}` : ""}
                  </span>
                </div>
                <div className="mm-profile-row-actions">
                  <a className="mm-profile-small-btn" href={`/api/v1/cvs/${cv.id}/download`}>
                    Download
                  </a>
                  {!cv.isDefault && cv.status === "ready" && (
                    <button
                      type="button"
                      className="mm-profile-small-btn"
                      disabled={busy !== null}
                      onClick={() =>
                        void run(`default-${cv.id}`, async () => {
                          setData(
                            await api<Dashboard>("/api/v1/profile/default-cv", {
                              method: "PATCH",
                              body: JSON.stringify({ cvId: cv.id }),
                            })
                          );
                        }, "Default CV updated.")
                      }
                    >
                      Make Default
                    </button>
                  )}
                  <button
                    type="button"
                    className="mm-profile-small-btn"
                    disabled={busy !== null}
                    onClick={() =>
                      void run(`edit-${cv.id}`, async () => {
                        const docId = await importToCvBuilder(cv.id);
                        navigate(`/cv-builder?doc=${docId}`);
                      })
                    }
                  >
                    Edit in CV Builder
                  </button>
                  <button
                    type="button"
                    className="mm-profile-small-btn is-danger"
                    disabled={busy !== null}
                    onClick={() =>
                      askConfirm({
                        title: "Delete this CV?",
                        message: `"${cv.filename}" will be deleted from your account. This cannot be undone.`,
                        action: () =>
                          run(`del-cv-${cv.id}`, async () => {
                            await api(`/api/v1/cvs/${cv.id}`, { method: "DELETE" });
                            setData(await api<Dashboard>("/api/v1/profile"));
                          }, "CV deleted."),
                      })
                    }
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mm-card mm-profile-card">
        <h2>CV Builder CVs</h2>
        <p className="mm-profile-muted">CVs you created with the CV Builder.</p>
        {data.builderCvs.length === 0 ? (
          <div className="mm-profile-empty">
            <p>Abhi koi CV Builder CV nahi hai.</p>
            <Link className="mm-btn" to="/cv-builder">
              Build CV
            </Link>
          </div>
        ) : (
          <ul className="mm-profile-list">
            {data.builderCvs.map((cv) => (
              <li className="mm-profile-row" key={cv.id}>
                <div className="mm-profile-row-main">
                  <strong>{cv.title}</strong>
                  <span>
                    {cv.template} template
                    {cv.targetRole ? ` · ${cv.targetRole}` : ""} · Updated {fmtDate(cv.updatedAt)}
                  </span>
                </div>
                <div className="mm-profile-row-actions">
                  <Link className="mm-profile-small-btn" to={`/cv-builder?doc=${cv.id}`}>
                    Open / Edit / Download
                  </Link>
                  <button
                    type="button"
                    className="mm-profile-small-btn is-danger"
                    disabled={busy !== null}
                    onClick={() =>
                      askConfirm({
                        title: "Delete this CV?",
                        message: `"${cv.title}" will be deleted from your account. This cannot be undone.`,
                        action: () =>
                          run(`del-doc-${cv.id}`, async () => {
                            await api(`/api/v1/cv-builder/${cv.id}`, { method: "DELETE" });
                            setData(await api<Dashboard>("/api/v1/profile"));
                          }, "CV deleted."),
                      })
                    }
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function Jobs({
  data,
  busy,
  run,
  load,
  askConfirm,
}: {
  data: Dashboard;
  busy: string | null;
  run: RunFn;
  load: () => Promise<void>;
  askConfirm: ConfirmAsk;
}) {
  const [editingId, setEditingId] = useState<number | null>(null);
  const [title, setTitle] = useState("");
  const [company, setCompany] = useState("");
  const [description, setDescription] = useState("");
  const [skills, setSkills] = useState("");

  function resetForm() {
    setEditingId(null);
    setTitle("");
    setCompany("");
    setDescription("");
    setSkills("");
  }

  function startEdit(job: SavedJob) {
    setEditingId(job.id);
    setTitle(job.title);
    setCompany(job.company);
    setDescription(job.description);
    setSkills(job.requiredSkills.join(", "));
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const body = {
      title: title.trim(),
      company: company.trim() || null,
      description: description.trim() || null,
      requiredSkills: skills.split(",").map((s) => s.trim()).filter(Boolean),
    };
    await run(
      "save-job",
      async () => {
        if (editingId !== null) {
          await api(`/api/v1/job-profiles/${editingId}`, {
            method: "PATCH",
            body: JSON.stringify(body),
          });
        } else {
          await api("/api/v1/job-profiles", {
            method: "POST",
            body: JSON.stringify(body),
          });
        }
        resetForm();
        await load();
      },
      editingId !== null ? "Practice job updated." : "Practice job saved."
    );
  }

  return (
    <>
      <section className="mm-card mm-profile-card">
        <h2>{editingId !== null ? "Edit practice job" : "Add a practice job"}</h2>
        <p className="mm-profile-muted">
          Save a job you want to practice for. Match % compares its required skills with the
          skills on your profile and CVs.
        </p>
        <form onSubmit={(e) => void onSubmit(e)} noValidate>
          <div className="mm-profile-form-grid">
            <TextField id="job-title" label="Job title" value={title} onChange={setTitle} maxLength={120} />
            <TextField id="job-company" label="Company (optional)" value={company} onChange={setCompany} maxLength={255} />
            <div className="is-wide">
              <TextField
                id="job-skills"
                label="Required skills (comma separated)"
                value={skills}
                onChange={setSkills}
              />
            </div>
            <div className="is-wide">
              <TextField
                id="job-description"
                label="Job description (optional)"
                value={description}
                onChange={setDescription}
                multiline
                maxLength={5000}
              />
            </div>
          </div>
          <div className="mm-profile-actions">
            <button type="submit" className="mm-btn" disabled={busy !== null || title.trim().length === 0}>
              {busy === "save-job" ? "Saving…" : editingId !== null ? "Save changes" : "Save job"}
            </button>
            {editingId !== null && (
              <button type="button" className="mm-btn mm-btn-ghost" onClick={resetForm}>
                Cancel edit
              </button>
            )}
          </div>
        </form>
      </section>

      <section className="mm-card mm-profile-card">
        <h2>Saved Jobs</h2>
        {data.savedJobs.length === 0 ? (
          <div className="mm-profile-empty">
            <p>Abhi koi practice job save nahi hai. Add one above to practice for a specific job.</p>
          </div>
        ) : (
          <ul className="mm-profile-list">
            {data.savedJobs.map((job) => (
              <li className="mm-profile-row" key={job.id}>
                <div className="mm-profile-row-main">
                  <strong>
                    {job.title}
                    {job.company ? ` · ${job.company}` : ""}
                  </strong>
                  <span>
                    Saved {fmtDate(job.createdAt)}
                    {job.requiredSkills.length > 0
                      ? ` · Skills: ${job.requiredSkills.join(", ")}`
                      : ""}
                  </span>
                  {job.description && (
                    <span>
                      {job.description.length > 180
                        ? `${job.description.slice(0, 180)}…`
                        : job.description}
                    </span>
                  )}
                </div>
                <div className="mm-profile-score">
                  {job.matchPercent !== null ? `${job.matchPercent}%` : "—"}
                  <small>CV match</small>
                </div>
                <div className="mm-profile-row-actions">
                  <Link
                    className="mm-profile-small-btn"
                    to={`/live-interview?role=${encodeURIComponent(job.title)}`}
                  >
                    Practice for this Job
                  </Link>
                  <button type="button" className="mm-profile-small-btn" onClick={() => startEdit(job)}>
                    Edit
                  </button>
                  <button
                    type="button"
                    className="mm-profile-small-btn is-danger"
                    disabled={busy !== null}
                    onClick={() =>
                      askConfirm({
                        title: "Remove this saved job?",
                        message: `"${job.title}" will be removed from your saved jobs.`,
                        action: () =>
                          run(`del-job-${job.id}`, async () => {
                            await api(`/api/v1/job-profiles/${job.id}`, { method: "DELETE" });
                            await load();
                          }, "Saved job removed."),
                      })
                    }
                  >
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function ProfileSettings({
  data,
  busy,
  run,
  setData,
  refreshAuth,
  theme,
  setTheme,
  onLogout,
}: {
  data: Dashboard;
  busy: string | null;
  run: RunFn;
  setData: (d: Dashboard) => void;
  refreshAuth: () => Promise<void>;
  theme: "light" | "dark";
  setTheme: (t: "light" | "dark") => void;
  onLogout: () => Promise<void>;
}) {
  const p = data.profile;
  const [form, setForm] = useState(() => formFromProfile(p));
  // Optimistic switch position so it does not snap back while saving.
  const [notificationsOn, setNotificationsOn] = useState(p.notificationsEnabled);
  useEffect(() => {
    setNotificationsOn(p.notificationsEnabled);
  }, [p.notificationsEnabled]);

  const set = (key: keyof typeof form) => (value: string) =>
    setForm((f) => ({ ...f, [key]: value }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await run(
      "save-profile",
      async () => {
        const updated = await api<Dashboard>("/api/v1/profile", {
          method: "PUT",
          body: JSON.stringify({
            ...form,
            skills: form.skills.split(",").map((s) => s.trim()).filter(Boolean),
          }),
        });
        setData(updated);
        setForm(formFromProfile(updated.profile));
        await refreshAuth();
      },
      "Profile saved."
    );
  }

  return (
    <>
      <section className="mm-card mm-profile-card">
        <h2>Profile details</h2>
        <p className="mm-profile-muted">
          Signed in as {p.email}
          {p.memberSince ? ` · Member since ${fmtDate(p.memberSince)}` : ""}. Email cannot be
          changed here.
        </p>
        <form onSubmit={(e) => void onSubmit(e)} noValidate>
          <div className="mm-profile-form-grid">
            <TextField id="profile-first" label="First name" value={form.firstName} onChange={set("firstName")} autoComplete="given-name" maxLength={80} />
            <TextField id="profile-last" label="Last name" value={form.lastName} onChange={set("lastName")} autoComplete="family-name" maxLength={80} />
            <TextField id="profile-phone" label="Phone" value={form.phone} onChange={set("phone")} type="tel" autoComplete="tel" maxLength={64} />
            <TextField id="profile-city" label="City" value={form.city} onChange={set("city")} autoComplete="address-level2" maxLength={120} />
            <TextField id="profile-education" label="Education" value={form.education} onChange={set("education")} maxLength={255} />
            <TextField id="profile-experience" label="Experience level" value={form.experienceLevel} onChange={set("experienceLevel")} maxLength={64} />
            <div className="is-wide">
              <TextField id="profile-role" label="Target job role" value={form.targetRole} onChange={set("targetRole")} maxLength={255} />
            </div>
            <div className="is-wide">
              <TextField id="profile-skills" label="Skills (comma separated)" value={form.skills} onChange={set("skills")} />
            </div>
            <TextField id="profile-linkedin" label="LinkedIn link" value={form.linkedinUrl} onChange={set("linkedinUrl")} type="url" maxLength={512} />
            <TextField id="profile-github" label="GitHub link" value={form.githubUrl} onChange={set("githubUrl")} type="url" maxLength={512} />
            <div className="is-wide">
              <TextField id="profile-portfolio" label="Portfolio link" value={form.portfolioUrl} onChange={set("portfolioUrl")} type="url" maxLength={512} />
            </div>
          </div>
          <div className="mm-profile-actions">
            <button type="submit" className="mm-btn" disabled={busy !== null}>
              {busy === "save-profile" ? "Saving…" : "Save profile"}
            </button>
          </div>
        </form>
      </section>

      <section className="mm-card mm-profile-card">
        <h2>Preferences</h2>
        <div className="mm-profile-switch">
          <div>
            <strong>Dark theme</strong>
            <div className="mm-profile-muted">Saved on this device.</div>
          </div>
          <input
            type="checkbox"
            aria-label="Dark theme"
            checked={theme === "dark"}
            onChange={(e) => setTheme(e.target.checked ? "dark" : "light")}
          />
        </div>
        <div className="mm-profile-switch">
          <div>
            <strong>Notifications</strong>
            <div className="mm-profile-muted">
              Interview and account notifications in the app and by email.
            </div>
          </div>
          <input
            type="checkbox"
            aria-label="Notifications"
            checked={notificationsOn}
            disabled={busy !== null}
            onChange={(e) => {
              const checked = e.target.checked;
              setNotificationsOn(checked);
              void run(
                "notifications",
                async () => {
                  try {
                    setData(
                      await api<Dashboard>("/api/v1/profile", {
                        method: "PUT",
                        body: JSON.stringify({ notificationsEnabled: checked }),
                      })
                    );
                  } catch (err) {
                    setNotificationsOn(!checked);
                    throw err;
                  }
                },
                checked ? "Notifications on." : "Notifications off."
              );
            }}
          />
        </div>
        <div className="mm-profile-actions" style={{ marginTop: 16 }}>
          <button
            type="button"
            className="mm-btn mm-btn-ghost"
            disabled={busy !== null}
            onClick={() => void run("logout", onLogout)}
          >
            Log out
          </button>
        </div>
      </section>

      {/* Existing change-password + delete-account sections (real APIs). */}
      <Settings />
    </>
  );
}
