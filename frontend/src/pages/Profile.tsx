/**
 * Dashboard home (/dashboard) and My Profile (/profile), 2026-12-20.
 *
 * Login lands on /dashboard: greeting, Up next, This week, Practise
 * cards, Recent sessions and the Resume row. /profile is the My
 * Profile page with left-side sections — Your details, Job search
 * goals, Saved Jobs, Account (Mentor removed 2026-12-21). While required profile fields are
 * missing, the dashboard shows a completion notification with a
 * button to /profile; it stops once the profile is complete.
 * Everything comes from GET /api/v1/profile, aggregated from the
 * user's real rows; empty histories show empty states, never sample
 * numbers. Old links keep working: /profile?tab=jobs|settings map to
 * the Saved Jobs / Account sections, ?tab=interviews → /history,
 * ?tab=cvs → /resume, ?tab=overview → /dashboard. The Account section
 * embeds the existing Settings page (change password / delete
 * account), so /settings keeps working too.
 */
import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import ConfirmModal from "../components/ConfirmModal";
import { InterviewRow, fmtDate } from "../components/DashboardRows";
import type {
  BuilderCv,
  ProfileInterview,
  SavedJob,
  UploadedCv,
} from "../components/DashboardRows";
import TextField from "../components/TextField";
import { useTheme } from "./theme";
import Settings from "./Settings";
import SaveNotice from "../components/SaveNotice";
import "./Profile.css";

type Section = "details" | "goals" | "jobs" | "account";

const SECTIONS: Array<{ id: Section; label: string }> = [
  { id: "details", label: "Your details" },
  { id: "goals", label: "Job search goals" },
  { id: "jobs", label: "Saved Jobs" },
  { id: "account", label: "Account" },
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
  country: string;
  city: string;
  education: string;
  experienceLevel: string;
  targetRole: string;
  industry: string;
  currentStatus: string;
  currentPost: string;
  currentJobTitle: string;
  completion: { complete: boolean; missing: string[] };
  displayTargetRole: string;
  skills: string[];
  linkedinUrl: string;
  githubUrl: string;
  portfolioUrl: string;
  notificationsEnabled: boolean;
  defaultCvId: number | null;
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
    country: p.country,
    city: p.city,
    education: p.education,
    experienceLevel: p.experienceLevel,
    targetRole: p.targetRole,
    industry: p.industry,
    currentStatus: p.currentStatus,
    currentPost: p.currentPost,
    currentJobTitle: p.currentJobTitle,
    skills: p.skills.join(", "),
    linkedinUrl: p.linkedinUrl,
    githubUrl: p.githubUrl,
    portfolioUrl: p.portfolioUrl,
  };
}

function errorText(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export default function Profile({ view = "dashboard" }: { view?: "dashboard" | "profile" }) {
  const { logout, refresh } = useAuth();
  const { theme, setTheme } = useTheme();
  const [params, setParams] = useSearchParams();
  const tabParam = params.get("tab");
  const sectionParam = params.get("section");
  // Old tab links map onto the new routes/sections.
  if (tabParam === "interviews") return <Navigate to="/history" replace />;
  if (tabParam === "cvs") return <Navigate to="/resume" replace />;
  if (view === "profile" && tabParam === "overview") return <Navigate to="/dashboard" replace />;
  const legacySection: Section | null =
    tabParam === "jobs" ? "jobs" : tabParam === "settings" ? "account" : null;
  const section: Section = SECTIONS.some((s) => s.id === sectionParam)
    ? (sectionParam as Section)
    : legacySection ?? "details";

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

  function goSection(next: Section) {
    setParams(next === "details" ? {} : { section: next });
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

  return (
    <div className="mm-profile">
      {view === "profile" && (
        <div className="mm-page-head mm-myprofile-head">
          <h1>My Profile</h1>
          <p>Your details and job search goals, so Sara knows your main goal.</p>
        </div>
      )}
      <div className={`mm-profile-layout${view === "dashboard" ? " is-home" : ""}`}>
        {view === "profile" && (
        <nav className="mm-profile-tabs" role="tablist" aria-label="My Profile sections">
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={section === s.id}
              className="mm-profile-tab"
              onClick={() => goSection(s.id)}
            >
              {s.label}
            </button>
          ))}
        </nav>
        )}

        <div className="mm-profile-main">
          {view === "profile" && profile && !profile.completion.complete && (
            <section className="mm-completion-banner" role="status">
              <div>
                <strong>Your profile is not complete yet</strong>
                <p>Still needed: {profile.completion.missing.join(", ")}.</p>
              </div>
            </section>
          )}
          {error && (
            <div role="alert" className="mm-alert mm-alert-error">
              {error}{" "}
              <button type="button" className="mm-text-link" onClick={() => void load()}>
                Try again
              </button>
            </div>
          )}
          {notice && <SaveNotice message={notice} onDismiss={() => setNotice(null)} />}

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
          ) : view === "dashboard" ? (
            <Overview data={data} />
          ) : section === "jobs" ? (
            <Jobs data={data} busy={busy} run={run} load={load} askConfirm={setConfirm} />
          ) : (
            <ProfileSettings
              section={section}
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

const COMPLETION_DISMISS_KEY = "mm-profile-completion-dismissed";

/**
 * Profile-completion notification (2026-12-21): shown after login /
 * signup while required fields are missing, with a button to My
 * Profile. Dismissing hides it for this browser session only — it
 * returns on the next login while the profile is still incomplete,
 * and never shows once the profile is complete.
 */
function CompletionBanner({ profile }: { profile: ProfileDetails }) {
  const [dismissed, setDismissed] = useState(
    () => sessionStorage.getItem(COMPLETION_DISMISS_KEY) === "1"
  );
  if (profile.completion.complete || dismissed) return null;
  return (
    <section className="mm-completion-banner" role="status" aria-label="Complete your profile">
      <div>
        <strong>Complete your profile first</strong>
        <p>
          Sara coaches you towards your main goal. Still needed:{" "}
          {profile.completion.missing.join(", ")}.
        </p>
      </div>
      <div className="mm-completion-actions">
        <Link className="mm-btn" to="/profile">
          Complete profile
        </Link>
        <button
          type="button"
          className="mm-btn mm-btn-ghost"
          onClick={() => {
            sessionStorage.setItem(COMPLETION_DISMISS_KEY, "1");
            setDismissed(true);
          }}
        >
          Later
        </button>
      </div>
    </section>
  );
}

function greetingForHour(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

const PRACTICE_CARDS = [
  {
    title: "Coaching Mode",
    text: "Sara interviews you from your CV and coaches you after every answer, in easy words.",
    url: "/interview-setup?mode=coach&title=Coaching+Mode&focus=Coach+interview+based+on+my+CV",
  },
  {
    title: "Practise for a specific job",
    text: "Paste one job description and Sara coaches you for that exact job — she corrects and appreciates you after every answer.",
    url: "/interview-setup?mode=job&title=Practise+for+a+specific+job&focus=Coaching+for+this+specific+job",
  },
  {
    title: "Real Interview",
    text: "No hints during the interview. Your English mistakes are listed with corrections at the end.",
    url: "/interview-setup?mode=real&title=Real+Interview&focus=Real+interview+with+English+check",
  },
  {
    title: "English Spoken and Communication",
    text: "A friendly chat with Sara to improve your spoken English and communication, with corrections as you talk.",
    url: "/interview-setup?mode=teach&title=English+Spoken+and+Communication&focus=English+spoken+and+communication+practice",
  },
];

function Overview({ data }: { data: Dashboard }) {
  const { profile, stats } = data;
  const recent = data.interviews.slice(0, 5);
  const firstName =
    profile.firstName?.trim() || profile.name.trim().split(/\s+/)[0] || "there";
  const greeting = greetingForHour(new Date().getHours());

  // This week = Sunday to Saturday, from the user's real interview dates.
  const now = new Date();
  const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay());
  const weekEnd = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 7);
  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const day = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + i);
    const count = data.interviews.filter((interview) => {
      if (!interview.date) return false;
      const d = new Date(interview.date);
      return (
        !Number.isNaN(d.getTime()) &&
        d.getFullYear() === day.getFullYear() &&
        d.getMonth() === day.getMonth() &&
        d.getDate() === day.getDate()
      );
    }).length;
    return { label: "SMTWTFS"[i], count };
  });
  const weekInterviews = data.interviews.filter((interview) => {
    if (!interview.date) return false;
    const d = new Date(interview.date);
    return !Number.isNaN(d.getTime()) && d >= weekStart && d < weekEnd;
  });
  const weekScores = weekInterviews
    .map((interview) => interview.score)
    .filter((score): score is number => score !== null);
  const weekAverage =
    weekScores.length > 0
      ? Math.round(weekScores.reduce((sum, score) => sum + score, 0) / weekScores.length)
      : null;
  const maxDayCount = Math.max(1, ...weekDays.map((day) => day.count));
  const resumeCount = data.uploadedCvs.length + data.builderCvs.length;

  return (
    <div className="mm-dash-home">
      <CompletionBanner profile={profile} />
      <div className="mm-dash-greeting">
        <div>
          <h1>
            {greeting}, {firstName}
          </h1>
          <p>Pick up where you left off, or try something new.</p>
        </div>
        <Link
          className="mm-dash-job-btn"
          to="/interview-setup?mode=job&title=Practise+for+a+specific+job&focus=Interview+for+this+specific+job"
        >
          + Practise for a specific job
        </Link>
      </div>

      <section className="mm-dash-upnext" aria-label="Up next">
        <span className="mm-dash-eyebrow">Up next</span>
        <h2>Pick your next session</h2>
        <p>Choose something to practise and start whenever you are ready.</p>
        <Link className="mm-dash-practise-btn" to="/practice">
          Practise
        </Link>
      </section>

      <section className="mm-dash-card" aria-label="This week">
        <div className="mm-dash-card-head">
          <h2>This week</h2>
          <Link className="mm-dash-text-link" to="/history">
            History →
          </Link>
        </div>
        <div className="mm-dash-week-stats">
          <div>
            <span>Sessions</span>
            <strong>{weekInterviews.length}</strong>
          </div>
          <div>
            <span>Average score</span>
            <strong>{weekAverage !== null ? `${weekAverage}%` : "—"}</strong>
          </div>
          <div>
            <span>All time</span>
            <strong>{stats.totalInterviews}</strong>
          </div>
        </div>
        <div className="mm-dash-week-bars" aria-label="Sessions per day this week">
          {weekDays.map((day, i) => (
            <div
              className="mm-dash-week-day"
              key={i}
              title={`${day.count} session${day.count === 1 ? "" : "s"}`}
            >
              <i
                style={{
                  height: day.count === 0 ? 4 : 10 + Math.round((day.count / maxDayCount) * 34),
                }}
              />
              <span>{day.label}</span>
            </div>
          ))}
        </div>
        <p className="mm-dash-note">Scores are readiness percentages from your saved reports.</p>
      </section>

      <section aria-label="Practise">
        <div className="mm-dash-card-head mm-dash-section-head">
          <h2>Practise</h2>
          <Link className="mm-dash-text-link" to="/practice">
            Show all →
          </Link>
        </div>
        <div className="mm-dash-practice-grid">
          {PRACTICE_CARDS.map((card) => (
            <article className="mm-dash-practice-card" key={card.title}>
              <span className="mm-dash-card-eyebrow">Practice</span>
              <h3>{card.title}</h3>
              <p>{card.text}</p>
              <Link className="mm-dash-open-btn" to={card.url}>
                Open
              </Link>
            </article>
          ))}
        </div>
      </section>

      <section className="mm-dash-card" aria-label="Recent sessions">
        <h2>Recent sessions</h2>
        {recent.length === 0 ? (
          <div className="mm-dash-empty">
            <strong>No sessions yet</strong>
            <p>Your scores and feedback will show up here after your first session.</p>
            <Link className="mm-dash-text-link" to="/practice">
              Find a session →
            </Link>
          </div>
        ) : (
          <ul className="mm-profile-list">
            {recent.map((interview) => (
              <InterviewRow key={interview.key} interview={interview} />
            ))}
          </ul>
        )}
      </section>

      <section className="mm-dash-resume-row" aria-label="Resume">
        <span className="mm-dash-resume-icon" aria-hidden="true">
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <path d="M14 2v6h6M9 13h6M9 17h6" />
          </svg>
        </span>
        <div>
          <strong>Resume</strong>
          <span>
            {resumeCount === 0
              ? "No resumes yet"
              : `${resumeCount} resume${resumeCount === 1 ? "" : "s"} saved`}
          </span>
        </div>
        <Link className="mm-dash-text-link" to="/resume">
          Open
        </Link>
      </section>

      <footer className="mm-dash-footer">
        <span>MockMate AI — practise the interview before the real one.</span>
        <span>© {now.getFullYear()} MockMate AI</span>
      </footer>
    </div>
  );
}

type RunFn = (key: string, action: () => Promise<void>, ok?: string) => Promise<void>;
type ConfirmAsk = (c: { title: string; message: string; action: () => Promise<void> }) => void;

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

const CURRENT_STATUS_OPTIONS = [
  { value: "student", label: "Student" },
  { value: "employed", label: "Employed" },
  { value: "intern", label: "Intern" },
  { value: "freelancer", label: "Freelancer" },
  { value: "job-seeker", label: "Job seeker" },
];

const EXPERIENCE_OPTIONS = [
  { value: "student-no-experience", label: "Student / no experience" },
  { value: "internship", label: "Internship" },
  { value: "remote-job", label: "Remote job" },
  { value: "freelance", label: "Freelance" },
  { value: "junior", label: "Junior" },
  { value: "mid-level", label: "Mid-level" },
  { value: "senior", label: "Senior" },
  { value: "lead-manager", label: "Lead / Manager" },
];

function SelectField({
  id,
  label,
  value,
  onChange,
  options,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
}) {
  // A legacy free-text value stays visible until a listed option is picked.
  const legacy = value && !options.some((o) => o.value === value) ? value : null;
  return (
    <div className="mm-field">
      <label className="mm-label" htmlFor={id}>
        {label}
      </label>
      <select
        id={id}
        className="mm-input"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">Select…</option>
        {legacy && <option value={legacy}>{legacy} (saved earlier)</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function ProfileSettings({
  section,
  data,
  busy,
  run,
  setData,
  refreshAuth,
  theme,
  setTheme,
  onLogout,
}: {
  section: Exclude<Section, "jobs">;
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

  async function save(body: Record<string, unknown>, ok: string) {
    await run(
      "save-profile",
      async () => {
        const updated = await api<Dashboard>("/api/v1/profile", {
          method: "PUT",
          body: JSON.stringify(body),
        });
        setData(updated);
        setForm(formFromProfile(updated.profile));
        await refreshAuth();
      },
      ok
    );
  }

  if (section === "details") {
    return (
      <section className="mm-card mm-profile-card">
        <h2>Your details</h2>
        <p className="mm-profile-muted">
          Signed in as {p.email}
          {p.memberSince ? ` · Member since ${fmtDate(p.memberSince)}` : ""}. Email cannot be
          changed here.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save(
              {
                firstName: form.firstName,
                lastName: form.lastName,
                phone: form.phone,
                country: form.country,
                city: form.city,
                education: form.education,
                currentStatus: form.currentStatus,
                currentPost: form.currentPost,
                currentJobTitle: form.currentJobTitle,
                linkedinUrl: form.linkedinUrl,
                githubUrl: form.githubUrl,
                portfolioUrl: form.portfolioUrl,
              },
              "Details saved."
            );
          }}
          noValidate
        >
          <div className="mm-profile-form-grid">
            <TextField id="profile-first" label="First name" value={form.firstName} onChange={set("firstName")} autoComplete="given-name" maxLength={80} />
            <TextField id="profile-last" label="Last name" value={form.lastName} onChange={set("lastName")} autoComplete="family-name" maxLength={80} />
            <TextField id="profile-phone" label="Phone (optional)" value={form.phone} onChange={set("phone")} type="tel" autoComplete="tel" maxLength={64} />
            <TextField id="profile-country" label="Country (required)" value={form.country} onChange={set("country")} autoComplete="country-name" maxLength={120} />
            <TextField id="profile-city" label="City (required)" value={form.city} onChange={set("city")} autoComplete="address-level2" maxLength={120} />
            <TextField id="profile-education" label="Education (required)" value={form.education} onChange={set("education")} maxLength={255} />
            <SelectField
              id="profile-current-status"
              label="Current status / role (required)"
              value={form.currentStatus}
              onChange={set("currentStatus")}
              options={CURRENT_STATUS_OPTIONS}
            />
            {form.currentStatus === "employed" && (
              <TextField id="profile-current-post" label="Current post (required)" value={form.currentPost} onChange={set("currentPost")} maxLength={255} />
            )}
            <TextField id="profile-current-job-title" label="Current job title (optional)" value={form.currentJobTitle} onChange={set("currentJobTitle")} maxLength={255} />
            <TextField id="profile-linkedin" label="LinkedIn link (optional)" value={form.linkedinUrl} onChange={set("linkedinUrl")} type="url" maxLength={512} />
            <TextField id="profile-github" label="GitHub link (optional)" value={form.githubUrl} onChange={set("githubUrl")} type="url" maxLength={512} />
            <div className="is-wide">
              <TextField id="profile-portfolio" label="Portfolio link (optional)" value={form.portfolioUrl} onChange={set("portfolioUrl")} type="url" maxLength={512} />
            </div>
          </div>
          <div className="mm-profile-actions">
            <button type="submit" className="mm-btn" disabled={busy !== null}>
              {busy === "save-profile" ? "Saving…" : "Save details"}
            </button>
          </div>
        </form>
      </section>
    );
  }

  if (section === "goals") {
    return (
      <section className="mm-card mm-profile-card">
        <h2>Job search goals</h2>
        <p className="mm-profile-muted">
          Your main goal, so Sara coaches and interviews you towards it.
          Experience level, target industry and skills are required.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save(
              {
                targetRole: form.targetRole,
                experienceLevel: form.experienceLevel,
                industry: form.industry,
                skills: form.skills.split(",").map((s) => s.trim()).filter(Boolean),
              },
              "Goals saved."
            );
          }}
          noValidate
        >
          <div className="mm-profile-form-grid">
            <div className="is-wide">
              <TextField id="profile-role" label="Target job role" value={form.targetRole} onChange={set("targetRole")} maxLength={255} />
            </div>
            <SelectField
              id="profile-experience"
              label="Experience level (required)"
              value={form.experienceLevel}
              onChange={set("experienceLevel")}
              options={EXPERIENCE_OPTIONS}
            />
            <TextField id="profile-industry" label="Target industry (required)" value={form.industry} onChange={set("industry")} maxLength={255} />
            <div className="is-wide">
              <TextField id="profile-skills" label="Skills (required, comma separated)" value={form.skills} onChange={set("skills")} />
            </div>
          </div>
          <div className="mm-profile-actions">
            <button type="submit" className="mm-btn" disabled={busy !== null}>
              {busy === "save-profile" ? "Saving…" : "Save goals"}
            </button>
          </div>
        </form>
      </section>
    );
  }

  return (
    <>
      <section className="mm-card mm-profile-card">
        <h2>Account</h2>
        <p className="mm-profile-muted">
          Signed in as {p.email}
          {p.memberSince ? ` · Member since ${fmtDate(p.memberSince)}` : ""}.
        </p>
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
            Logout
          </button>
        </div>
      </section>

      {/* Existing change-password + delete-account sections (real APIs). */}
      <Settings />
    </>
  );
}
