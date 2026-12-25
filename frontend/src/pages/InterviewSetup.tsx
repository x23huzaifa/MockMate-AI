/**
 * Pre-interview setup page (/interview-setup).
 *
 * Coaching Mode and Real Interview (2026-12-21) have their own setup
 * flow: Practice card -> mode form -> confirmation card -> Live
 * Interview, where Sara shows and the session starts with the form
 * data in her prompt (saved with the session, migration 0024).
 *
 * - Coaching form: name + skills from the profile (extra skills can
 *   be added), target job, position/level (required), CV upload or a
 *   saved resume from Your resumes, language (required).
 * - Practise for a specific job (2026-12-25) is COACHING for one
 *   specific job: profile information prefilled (extra info/skills
 *   can be added), the specific job + its pasted job description,
 *   CV upload or a saved resume, language and level. Sara coaches
 *   from the job description + CV, correcting/appreciating live.
 * - Real Interview form is stricter: job title, current job title,
 *   target job, position/level, company (optional), "Paste the job
 *   description", required skills, language and an updated CV are
 *   all required (company excepted). The job also saves under
 *   Saved Jobs in My Profile so it can be practised again.
 * - Layout (2026-12-25): the form sits on one side, narrower than
 *   before, with the mode description beside it. No saved-jobs tab
 *   on this page (saved jobs live in My Profile) and no separate
 *   disclaimer box — that guidance is the short description under
 *   the mode heading.
 * - Confirmation card: left = session details + "Your role / agenda",
 *   right = requirements checklist (internet, microphone test,
 *   language confirmed). Start is enabled only when confirmed.
 *
 * English Spoken and Communication (teach, 2026-12-21) has NO form:
 * the card opens straight on a confirmation page (description,
 * requirements, only Level + Topic choices), then Sara starts a
 * friendly English session on the Live Interview page. Friendly Talk
 * was removed as a separate mode — it lives inside English mode;
 * old ?mode=friend links land here as English Spoken.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import {
  ENGLISH_LEVELS,
  ENGLISH_TOPICS,
  MODE_SETUP_STORAGE_KEY,
  POSITION_LEVELS,
  SESSION_LANGUAGES,
  englishTopicLabel,
  parseCoachMode,
  positionLevelLabel,
  sessionLanguageLabel,
  type CoachMode,
  type EnglishLevel,
  type EnglishTopic,
  type ModeSetup,
  type PositionLevel,
  type SessionLanguage,
} from "../lib/interviewExtras";
import { uploadCv } from "../lib/liveInterviewApi";
import type { BuilderCv, SavedJob, UploadedCv } from "../components/DashboardRows";
import { fmtDate } from "../components/DashboardRows";
import SaveNotice from "../components/SaveNotice";
import "./Profile.css";
import "./AppPages.css";

const MODE_HEADINGS: Record<CoachMode, { label: string; about: string; note: string }> = {
  coach: {
    label: "Coaching Mode",
    about:
      "Sara coaches you step by step: your two-minute elevator pitch, your introduction, CV and project answers, HR questions, STAR answers and technical questions in simple words.",
    note: "Coaching is on: Sara explains, gives an example, you practise, and she gives feedback after every answer.",
  },
  job: {
    label: "Practise for a specific job",
    about:
      "Coaching for one specific job — Frontend, Backend, Database, Data Science, any job. Paste the job description and Sara coaches you from it and your CV: the questions this job will ask, and how to answer them.",
    note: "Coaching is on: after every answer Sara corrects you and asks you to say it again, or appreciates you when it is good. She guides and motivates you for this job.",
  },
  real: {
    label: "Real Interview",
    about:
      "A real-interview simulation with Sara, based on the job description, your CV and the required skills, plus an English check at the end.",
    note: "No hints during the interview, like the real thing. Your English mistakes are listed with corrections in the results.",
  },
  teach: {
    label: "English Spoken and Communication",
    about:
      "A friendly chat with Sara to improve your spoken English and communication. No form, no interview pressure — just talk, and Sara corrects your sentences, verbs and words as you go.",
    note: "Friendly talk, professional talk, any mood — Sara has no problem. Her job is only your English: wrong sentence, wrong verb or weak word, she shows the better line and you say it again.",
  },
  // Removed as a separate mode (2026-12-21); old links parse to teach.
  friend: {
    label: "English Spoken and Communication",
    about: "A friendly chat with Sara to improve your spoken English and communication.",
    note: "Friendly talk now lives inside English Spoken and Communication.",
  },
};

interface SetupProfile {
  name: string;
  firstName: string;
  skills: string[];
  targetRole: string;
  currentJobTitle: string;
  currentStatus: string;
  industry: string;
  experienceLevel: string;
  mentorLanguage: string;
  defaultCvId: number | null;
}

interface SetupData {
  profile: SetupProfile;
  savedJobs: SavedJob[];
  uploadedCvs: UploadedCv[];
  builderCvs: BuilderCv[];
}

type Step = "form" | "confirm";
type MicState = "untested" | "testing" | "ok" | "blocked" | "typing";

function splitSkills(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(",")) {
    const s = part.trim();
    if (s && !out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s);
  }
  return out;
}

export default function InterviewSetup() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [mode, setMode] = useState<CoachMode>(() => parseCoachMode(params.get("mode")));
  // Job role practice (2026-12-25): opened from a role card; the form
  // auto-fills from the role and the user only chooses coaching vs
  // real interview and whether to upload a CV.
  const isRolePractice = params.get("rolePractice") === "1";
  const roleSkills = (params.get("skills") ?? "").slice(0, 300);
  const isRestart = params.get("restart") === "1";
  const heading = MODE_HEADINGS[mode];
  const cardTitle = (params.get("title") ?? "").slice(0, 80);
  const [baseFocus, setBaseFocus] = useState((params.get("focus") ?? "").slice(0, 120));
  const isStrict = mode === "real";
  const isJob = mode === "job";
  const hasJobForm = isStrict || isJob;
  const isModeFlow = mode === "coach" || hasJobForm;
  const isEnglish = mode === "teach";

  const [step, setStep] = useState<Step>("form");
  const [data, setData] = useState<SetupData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [company, setCompany] = useState("");
  const [description, setDescription] = useState(() =>
    isRolePractice
      ? `${(params.get("role") ?? "This job").slice(0, 120)} role practice. Skills for this role: ${roleSkills}. Sara should ask this role's interview questions from the candidate's CV and these skills.`
      : ""
  );

  // Coaching / Real Interview form.
  const [name, setName] = useState("");
  const [profileSkills, setProfileSkills] = useState<string[]>([]);
  const [extraSkills, setExtraSkills] = useState("");
  const [targetJob, setTargetJob] = useState((params.get("role") ?? "").slice(0, 120));
  const [jobTitle, setJobTitle] = useState((params.get("role") ?? "").slice(0, 120));
  const [currentJobTitle, setCurrentJobTitle] = useState("");
  const [positionLevel, setPositionLevel] = useState<PositionLevel | "">("");
  const [sessionLanguage, setSessionLanguage] = useState<SessionLanguage | "">("");
  const [requiredSkills, setRequiredSkills] = useState(isRolePractice ? roleSkills : "");
  const [cvId, setCvId] = useState<number | null>(null);
  const [cvName, setCvName] = useState("");
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Confirmation card requirements.
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine
  );
  const [micState, setMicState] = useState<MicState>("untested");
  const [micMessage, setMicMessage] = useState("");
  const [languageConfirmed, setLanguageConfirmed] = useState(false);

  // English Spoken: only Level + Topic on the confirmation page.
  const [englishLevel, setEnglishLevel] = useState<EnglishLevel | "">("");
  const [englishTopic, setEnglishTopic] = useState<EnglishTopic | "">("");

  const load = useCallback(async () => {
    try {
      const loaded = await api<SetupData>("/api/v1/profile");
      setData(loaded);
      const p = loaded.profile;
      if (p) {
        setName((prev) => prev || p.name || "");
        setProfileSkills(Array.isArray(p.skills) ? p.skills : []);
        setCurrentJobTitle((prev) => prev || p.currentJobTitle || "");
        if (isRolePractice) {
          // Auto-filled role form: level + language default from the
          // profile (still changeable), CV preselected below.
          setPositionLevel((prev) =>
            prev ||
            (POSITION_LEVELS.some((l) => l.id === p.experienceLevel)
              ? (p.experienceLevel as PositionLevel)
              : "junior")
          );
          setSessionLanguage((prev) =>
            prev ||
            (SESSION_LANGUAGES.some((l) => l.id === p.mentorLanguage)
              ? (p.mentorLanguage as SessionLanguage)
              : "mix")
          );
          setTargetJob((prev) => prev || p.targetRole || "");
        }
        if (isRestart) {
          // Recent-session restart: refill the saved setup form and go
          // straight to confirmation — no form to fill again. Anything
          // the old session did not save stays for the form step.
          try {
            const raw = window.sessionStorage.getItem("mm-restart-setup");
            const r = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
            if (r) {
              if (typeof r.targetJob === "string" && r.targetJob) setTargetJob(r.targetJob);
              if (typeof r.role === "string" && r.role) setJobTitle(r.role);
              if (typeof r.currentJobTitle === "string") setCurrentJobTitle(r.currentJobTitle);
              if (typeof r.company === "string") setCompany(r.company);
              if (typeof r.jobDescription === "string") setDescription(r.jobDescription);
              if (Array.isArray(r.skills)) setRequiredSkills(r.skills.join(", "));
              if (POSITION_LEVELS.some((l) => l.id === r.positionLevel))
                setPositionLevel(r.positionLevel as PositionLevel);
              if (SESSION_LANGUAGES.some((l) => l.id === r.sessionLanguage))
                setSessionLanguage(r.sessionLanguage as SessionLanguage);
              if (typeof r.cvId === "number") {
                const saved = (loaded.uploadedCvs ?? []).find(
                  (c) => c.id === r.cvId && c.status === "ready"
                );
                if (saved) {
                  setCvId(saved.id);
                  setCvName(saved.filename);
                }
              }
              if (typeof r.practiceFocus === "string" && r.practiceFocus)
                setBaseFocus(r.practiceFocus.slice(0, 120));
              if (r.mode === "teach" && typeof r.targetJob === "string")
                setEnglishTopic(r.targetJob as EnglishTopic);
              const complete =
                typeof r.positionLevel === "string" &&
                typeof r.sessionLanguage === "string" &&
                typeof r.cvId === "number" &&
                (r.mode === "coach" ||
                  (typeof r.jobDescription === "string" && r.jobDescription.trim() !== ""));
              if (complete && r.mode !== "teach") setStep("confirm");
              else if (r.mode !== "teach")
                setNotice(
                  "This older session did not save the full form, so check the details below once — next time it will restart in one tap."
                );
            }
          } catch {
            /* broken storage: normal form */
          }
        }
        // Preselect the default ready CV, else the newest ready one.
        const ready = (loaded.uploadedCvs ?? []).filter((c) => c.status === "ready");
        const chosen =
          ready.find((c) => c.id === p.defaultCvId) ?? ready[0] ?? null;
        if (chosen) {
          setCvId((prev) => prev ?? chosen.id);
          setCvName((prev) => prev || chosen.filename);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load your saved jobs.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  // ---- Coaching / Real Interview flow ------------------------------------

  const readyCvs = (data?.uploadedCvs ?? []).filter((c) => c.status === "ready");
  const builderCvs = data?.builderCvs ?? [];
  const coachingSkills = [...profileSkills, ...splitSkills(extraSkills)].filter(
    (s, i, all) => all.findIndex((o) => o.toLowerCase() === s.toLowerCase()) === i
  );
  // Specific-job coaching: profile skills + extra skills + the skills
  // this job needs, de-duplicated.
  const jobSkills = [...coachingSkills, ...splitSkills(requiredSkills)].filter(
    (s, i, all) => all.findIndex((o) => o.toLowerCase() === s.toLowerCase()) === i
  );

  function pickCv(id: number, filename: string) {
    setCvId(id);
    setCvName(filename);
    setError(null);
  }

  async function onCvFile(file: File | undefined) {
    if (!file) return;
    setBusy("cv-upload");
    setError(null);
    setUploadProgress(0);
    try {
      const uploaded = await uploadCv(file, setUploadProgress);
      if (uploaded.status !== "ready") {
        throw new Error(
          uploaded.errorMessage ??
            "We couldn't read this CV. Try the DOCX version of your CV."
        );
      }
      pickCv(uploaded.id, uploaded.originalFilename);
      setNotice("CV uploaded and selected for this session.");
      await load();
      pickCv(uploaded.id, uploaded.originalFilename);
    } catch (err) {
      setError(err instanceof Error ? err.message : "CV upload failed. Please try again.");
    } finally {
      setBusy(null);
      setUploadProgress(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function validateModeForm(): string | null {
    if (mode === "coach") {
      if (!name.trim()) return "Please write your name.";
      if (!targetJob.trim()) return "Please write your target job.";
    } else if (isJob) {
      if (!name.trim()) return "Please write your name.";
      if (!jobTitle.trim()) return "Please write the specific job you are practising for.";
      if (!targetJob.trim()) return "Please write the target job this coaching is for.";
      if (!description.trim()) return "Please paste the job description.";
    } else {
      if (!jobTitle.trim()) return "Please write the job title.";
      if (!currentJobTitle.trim() && !isRolePractice)
        return "Please write your current job title.";
      if (!targetJob.trim()) return "Please write the target job this interview is for.";
      if (!description.trim()) return "Please paste the job description.";
      if (splitSkills(requiredSkills).length === 0)
        return "Please write the required skills for this job.";
    }
    if (!positionLevel) return "Please choose the position / level you are preparing for.";
    if (!sessionLanguage) return "Please choose the language for this session.";
    if (cvId === null) {
      return isStrict
        ? "Please upload your updated CV, or select a saved resume. This interview needs your CV."
        : isJob
          ? "Please upload your CV, or select a saved resume. Sara coaches you from your CV and the job description."
          : "Please upload your CV, or select a saved resume from Your resumes.";
    }
    return null;
  }

  function onModeFormSubmit(e: FormEvent) {
    e.preventDefault();
    const problem = validateModeForm();
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setStep("confirm");
    window.scrollTo({ top: 0 });
  }

  async function testMicrophone() {
    setMicState("testing");
    setMicMessage("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setMicState("blocked");
      setMicMessage(
        "This browser cannot test the microphone. You can still start and type your answers."
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      setMicState("ok");
      setMicMessage("Microphone is working. Sara will be able to hear you.");
    } catch {
      setMicState("blocked");
      setMicMessage(
        "Microphone permission was blocked. Allow the microphone in your browser address bar, then test again — or choose to type your answers."
      );
    }
  }

  const requirementsMet =
    online && languageConfirmed && (micState === "ok" || micState === "typing");

  async function startModeSession() {
    if (!requirementsMet || cvId === null || !positionLevel || !sessionLanguage) return;
    if (mode !== "coach" && !hasJobForm) return;
    setBusy("start");
    setError(null);
    try {
      // Job-description modes: the job also saves under Saved Jobs (My Profile).
      if (hasJobForm) {
        await api("/api/v1/job-profiles", {
          method: "POST",
          body: JSON.stringify({
            title: jobTitle.trim(),
            company: company.trim() || null,
            description: description.trim() || null,
            requiredSkills: splitSkills(requiredSkills),
          }),
        });
      }
      const setup: ModeSetup = {
        mode,
        cvId,
        cvName,
        targetJob: targetJob.trim(),
        positionLevel,
        language: sessionLanguage,
        skills: isStrict ? splitSkills(requiredSkills) : isJob ? jobSkills : coachingSkills,
        currentJobTitle: currentJobTitle.trim(),
        company: company.trim(),
        jobDescription: hasJobForm ? description.trim() : "",
        focus: (baseFocus || `${heading.label} practice`).slice(0, 120),
      };
      try {
        window.sessionStorage.setItem(MODE_SETUP_STORAGE_KEY, JSON.stringify(setup));
      } catch {
        /* storage blocked: Live Interview still opens with mode + role */
      }
      const next = new URLSearchParams();
      next.set("mode", mode);
      next.set("role", (hasJobForm ? jobTitle : targetJob).trim().slice(0, 80));
      next.set("cv", String(cvId));
      next.set("autostart", "1");
      navigate(`/live-interview?${next.toString()}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start. Please try again.");
      setBusy(null);
    }
  }

  // ---- English Spoken: confirmation page only, no form -------------------

  const englishRequirementsMet =
    online &&
    languageConfirmed &&
    (micState === "ok" || micState === "typing") &&
    englishLevel !== "" &&
    englishTopic !== "" &&
    cvId !== null;

  function startEnglishSession() {
    if (!englishRequirementsMet || cvId === null || !englishLevel || !englishTopic) return;
    const setup: ModeSetup = {
      mode: "teach",
      cvId,
      cvName,
      targetJob: englishTopic,
      positionLevel: "junior",
      language: "english",
      englishLevel,
      englishTopic,
      skills: [],
      currentJobTitle: "",
      company: "",
      jobDescription: "",
      focus: `English Spoken and Communication — ${englishTopicLabel(englishTopic)}`,
    };
    try {
      window.sessionStorage.setItem(MODE_SETUP_STORAGE_KEY, JSON.stringify(setup));
    } catch {
      /* storage blocked: Live Interview still opens in English mode */
    }
    const next = new URLSearchParams();
    next.set("mode", "teach");
    next.set("cv", String(cvId));
    next.set("autostart", "1");
    navigate(`/live-interview?${next.toString()}`);
  }

  const agenda =
    mode === "job"
      ? [
          "Sara coaches you for this specific job: she tells you the kind of questions this job description will ask, and how to answer them.",
          "She asks from the job description and your CV, then you answer in your own words.",
          "After every answer she corrects you and asks you to say it again, or appreciates you when it is good — and keeps your confidence up.",
          "Your role: explain yourself, your experience, projects and skills for this job, and retry when Sara asks you to try again.",
        ]
      : mode === "coach"
        ? [
          "Sara explains one topic at a time in easy words, starting with your introduction and two-minute elevator pitch.",
          "She gives an example line from your CV, then you practise it in your own words.",
          "After every answer she tells you what was good, what was weak, and the better line to say.",
            "Your role: speak or type your practice answers, and retry when Sara asks you to try again.",
          ]
        : [
          "Sara runs the interview like a real interviewer for this job — no hints, no coaching during the session.",
          "Questions come from the job description, your CV and the required skills, with follow-ups on your answers.",
          "Your role: answer as you would in the real interview, in the language you confirmed.",
            "When you finish, your results, score and English check save to History.",
          ];

  return (
    <div className="mm-profile">
      <div className="mm-dash-home">
        <div className="mm-page-head">
          <Link className="mm-dash-text-link" to="/practice">
            ← Back to Practice
          </Link>
          <h1>{cardTitle || heading.label}</h1>
          <p>
            {heading.about} {heading.note} Keep your internet connected
            and your microphone ready (typing your answers always works), and confirm your
            language on the next step. Sara is MockMate's AI interviewer for practice, not a
            real employer — your session and feedback save to your History.
            {isEnglish
              ? " No form to fill — choose your level and topic, confirm the requirements, and Sara starts."
              : step === "form"
                ? " Fill this form first — then you will confirm the details before Sara starts."
                : " Confirm the details and requirements — then Sara starts on the Live Interview page."}
          </p>
        </div>

        {error && (
          <div role="alert" className="mm-alert mm-alert-error">
            {error}
          </div>
        )}
        {notice && <SaveNotice message={notice} onDismiss={() => setNotice(null)} />}

        {isEnglish ? (
          <section className="mm-dash-card" aria-label="Confirm before you start">
            <h2>Your English session — confirm before you start</h2>
            <div className="mm-confirm-grid">
              <div className="mm-confirm-left">
                <h3>About this mode</h3>
                <p className="mm-confirm-about">
                  Sara will introduce the English Spoken and Communication mode, then talk
                  with you like a friend — friendly or professional, any mood is fine. She
                  asks questions, you answer in English, and she corrects you as you go:
                  wrong sentence, wrong verb or tense, weak word — she shows the better
                  line and you say it again. Stuck somewhere? She explains in Roman Urdu,
                  then you practise it in English.
                </p>
                <div className="mm-jobad-grid">
                  <div>
                    <label className="mm-label" htmlFor="english-level">
                      Your English level
                    </label>
                    <select
                      id="english-level"
                      className="mm-input"
                      value={englishLevel}
                      onChange={(e) => setEnglishLevel(e.target.value as EnglishLevel | "")}
                    >
                      <option value="">Choose level…</option>
                      {ENGLISH_LEVELS.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mm-label" htmlFor="english-topic">
                      Talk topic
                    </label>
                    <select
                      id="english-topic"
                      className="mm-input"
                      value={englishTopic}
                      onChange={(e) => setEnglishTopic(e.target.value as EnglishTopic | "")}
                    >
                      <option value="">Choose topic…</option>
                      {ENGLISH_TOPICS.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <h3>Your role / agenda</h3>
                <ul className="mm-confirm-agenda">
                  <li>Answer Sara in English, in your own words — short answers are fine.</li>
                  <li>When she corrects a line, say the better line again out loud.</li>
                  <li>
                    At the end you get your mistakes, weak areas and a small daily practice
                    plan, saved to History.
                  </li>
                </ul>
                {cvId === null && (
                  <div className="mm-jobad-actions">
                    <span className="mm-jobad-note">
                      One saved CV is needed to start a session. Upload it once — Sara will
                      not ask CV questions in this mode.
                    </span>
                    <button
                      type="button"
                      className="mm-btn mm-btn-ghost"
                      disabled={busy !== null}
                      onClick={() => fileRef.current?.click()}
                    >
                      {busy === "cv-upload"
                        ? `Uploading CV… ${uploadProgress ?? 0}%`
                        : "Upload CV from your laptop"}
                    </button>
                    <input
                      ref={fileRef}
                      type="file"
                      accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                      hidden
                      onChange={(e) => void onCvFile(e.target.files?.[0])}
                    />
                  </div>
                )}
              </div>

              <div className="mm-confirm-right">
                <h3>Requirements</h3>
                <ul className="mm-confirm-checks">
                  <li className={online ? "is-ok" : "is-bad"}>
                    <strong>{online ? "✓ Internet connected" : "✕ No internet connection"}</strong>
                    <span>
                      {online
                        ? "Keep your internet connected during the whole session."
                        : "Connect to the internet first — Sara needs it to talk with you."}
                    </span>
                  </li>
                  <li className={micState === "ok" || micState === "typing" ? "is-ok" : ""}>
                    <strong>
                      {micState === "ok"
                        ? "✓ Microphone tested"
                        : micState === "typing"
                          ? "✓ You will type your answers"
                          : "Microphone test"}
                    </strong>
                    <span>
                      {micMessage ||
                        "Test your microphone so Sara can hear you. Typing always works too."}
                    </span>
                    <span className="mm-confirm-mic-actions">
                      <button
                        type="button"
                        className="mm-profile-small-btn"
                        disabled={micState === "testing" || busy !== null}
                        onClick={() => void testMicrophone()}
                      >
                        {micState === "testing" ? "Testing…" : "Test microphone"}
                      </button>
                      {micState !== "typing" && (
                        <button
                          type="button"
                          className="mm-profile-small-btn"
                          disabled={busy !== null}
                          onClick={() => {
                            setMicState("typing");
                            setMicMessage("No problem — you can type every answer in the chat box.");
                          }}
                        >
                          I will type my answers
                        </button>
                      )}
                    </span>
                  </li>
                  <li className={languageConfirmed ? "is-ok" : ""}>
                    <strong>
                      {languageConfirmed ? "✓ Language confirmed" : "Confirm the language"}
                    </strong>
                    <label className="mm-confirm-lang">
                      <input
                        type="checkbox"
                        checked={languageConfirmed}
                        onChange={(e) => setLanguageConfirmed(e.target.checked)}
                      />
                      We will talk in English. If I get stuck, Sara explains in Roman Urdu.
                    </label>
                  </li>
                </ul>
                <div className="mm-jobad-actions">
                  <button
                    type="button"
                    className="mm-btn"
                    disabled={!englishRequirementsMet || busy !== null}
                    onClick={startEnglishSession}
                  >
                    Start English session with Sara
                  </button>
                </div>
                {!englishRequirementsMet && (
                  <p className="mm-jobad-note">
                    The start button opens when you choose a level and topic, the internet is
                    connected, the microphone is tested (or you choose typing), and the
                    language is confirmed.
                  </p>
                )}
              </div>
            </div>
          </section>
        ) : isModeFlow && step === "confirm" ? (
          <section className="mm-dash-card" aria-label="Confirm before you start">
            <h2>
              {mode === "coach" ? "Your coaching session" : mode === "job" ? "Your specific-job coaching session" : "Your real interview"} — confirm
              before you start
            </h2>
            <div className="mm-confirm-grid">
              <div className="mm-confirm-left">
                <h3>Session details</h3>
                <dl className="mm-confirm-details">
                  <div>
                    <dt>Mode</dt>
                    <dd>{heading.label}</dd>
                  </div>
                  <div>
                    <dt>{hasJobForm ? "Job title" : "Target job"}</dt>
                    <dd>{hasJobForm ? jobTitle.trim() : targetJob.trim()}</dd>
                  </div>
                  {hasJobForm && (
                    <div>
                      <dt>Target job</dt>
                      <dd>{targetJob.trim()}</dd>
                    </div>
                  )}
                  <div>
                    <dt>Position / level</dt>
                    <dd>{positionLevelLabel(positionLevel)}</dd>
                  </div>
                  {hasJobForm && currentJobTitle.trim() && (
                    <div>
                      <dt>Your current job title</dt>
                      <dd>{currentJobTitle.trim()}</dd>
                    </div>
                  )}
                  {hasJobForm && company.trim() && (
                    <div>
                      <dt>Company</dt>
                      <dd>{company.trim()}</dd>
                    </div>
                  )}
                  <div>
                    <dt>CV selected</dt>
                    <dd>{cvName || "Your saved CV"}</dd>
                  </div>
                  <div>
                    <dt>Your information</dt>
                    <dd>
                      {name.trim() || data?.profile?.name || "—"}
                      {data?.profile?.currentStatus
                        ? ` · ${data.profile.currentStatus}`
                        : ""}
                      {data?.profile?.industry ? ` · ${data.profile.industry}` : ""}
                    </dd>
                  </div>
                  <div>
                    <dt>{isStrict ? "Required skills" : isJob ? "Skills for this job" : "Skills to practise"}</dt>
                    <dd>
                      {(isStrict
                        ? splitSkills(requiredSkills)
                        : isJob
                          ? jobSkills
                          : coachingSkills
                      ).join(
                        ", "
                      ) || "From your CV and profile"}
                    </dd>
                  </div>
                  <div>
                    <dt>Language</dt>
                    <dd>{sessionLanguageLabel(sessionLanguage)}</dd>
                  </div>
                </dl>
                <p className="mm-confirm-about">
                  {mode === "coach"
                    ? `This coaching session is for the ${targetJob.trim()} job at ${positionLevelLabel(positionLevel)} level. Sara will teach and coach you from your CV — this is practice, not a test.`
                    : isJob
                      ? `This coaching session is for the specific ${jobTitle.trim()} job at ${positionLevelLabel(positionLevel)} level. Sara will coach you from the job description you pasted and your CV — correcting, appreciating and motivating you after every answer.`
                      : `This real interview is for the ${jobTitle.trim()} job at ${positionLevelLabel(positionLevel)} level. Sara will interview you from the job description you pasted, your CV and the required skills.`}
                </p>
                <h3>Your role / agenda</h3>
                <ul className="mm-confirm-agenda">
                  {agenda.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>

              <div className="mm-confirm-right">
                <h3>Requirements</h3>
                <ul className="mm-confirm-checks">
                  <li className={online ? "is-ok" : "is-bad"}>
                    <strong>{online ? "✓ Internet connected" : "✕ No internet connection"}</strong>
                    <span>
                      {online
                        ? "Keep your internet connected during the whole session."
                        : "Connect to the internet first — Sara needs it to talk with you."}
                    </span>
                  </li>
                  <li className={micState === "ok" || micState === "typing" ? "is-ok" : ""}>
                    <strong>
                      {micState === "ok"
                        ? "✓ Microphone tested"
                        : micState === "typing"
                          ? "✓ You will type your answers"
                          : "Microphone test"}
                    </strong>
                    <span>
                      {micMessage ||
                        "Test your microphone so Sara can hear you. Typing always works too."}
                    </span>
                    <span className="mm-confirm-mic-actions">
                      <button
                        type="button"
                        className="mm-profile-small-btn"
                        disabled={micState === "testing" || busy !== null}
                        onClick={() => void testMicrophone()}
                      >
                        {micState === "testing" ? "Testing…" : "Test microphone"}
                      </button>
                      {micState !== "typing" && (
                        <button
                          type="button"
                          className="mm-profile-small-btn"
                          disabled={busy !== null}
                          onClick={() => {
                            setMicState("typing");
                            setMicMessage("No problem — you can type every answer in the chat box.");
                          }}
                        >
                          I will type my answers
                        </button>
                      )}
                    </span>
                  </li>
                  <li className={languageConfirmed ? "is-ok" : ""}>
                    <strong>
                      {languageConfirmed ? "✓ Language confirmed" : "Confirm your language"}
                    </strong>
                    <label className="mm-confirm-lang">
                      <input
                        type="checkbox"
                        checked={languageConfirmed}
                        onChange={(e) => setLanguageConfirmed(e.target.checked)}
                      />
                      Sara will talk with me in {sessionLanguageLabel(sessionLanguage)}.
                    </label>
                  </li>
                </ul>
                <div className="mm-jobad-actions">
                  <button
                    type="button"
                    className="mm-btn"
                    disabled={!requirementsMet || busy !== null}
                    onClick={() => void startModeSession()}
                  >
                    {busy === "start"
                      ? "Starting…"
                      : mode === "coach"
                        ? "Start coaching with Sara"
                        : mode === "job"
                          ? "Start specific-job coaching with Sara"
                          : "Start real interview with Sara"}
                  </button>
                  <button
                    type="button"
                    className="mm-btn mm-btn-ghost"
                    disabled={busy !== null}
                    onClick={() => setStep("form")}
                  >
                    Back to form
                  </button>
                </div>
                {!requirementsMet && (
                  <p className="mm-jobad-note">
                    The start button opens when the internet is connected, the microphone is
                    tested (or you choose typing), and the language is confirmed.
                  </p>
                )}
              </div>
            </div>
          </section>
        ) : (
          <div className="mm-setup-layout">
          <section className="mm-dash-card mm-setup-form" aria-label="Interview details">
            <h2>{isRolePractice ? `${cardTitle || jobTitle} practice` : `${heading.label} form`}</h2>
            {isRolePractice && (
              <fieldset className="mm-jobad-wide">
                <legend className="mm-label">
                  How do you want to practise this job role?
                </legend>
                <label className="mm-cv-pick">
                  <input
                    type="radio"
                    name="role-practice-mode"
                    checked={mode === "job"}
                    onChange={() => setMode("job")}
                  />
                  <span>
                    <strong>Coaching for this job</strong>
                    <small>
                      Like Practise for a specific job — Sara corrects and appreciates you
                      after every answer and guides you.
                    </small>
                  </span>
                </label>
                <label className="mm-cv-pick">
                  <input
                    type="radio"
                    name="role-practice-mode"
                    checked={mode === "real"}
                    onChange={() => setMode("real")}
                  />
                  <span>
                    <strong>Real Interview</strong>
                    <small>
                      No hints during the interview. Feedback, score and English corrections
                      come in the results.
                    </small>
                  </span>
                </label>
                <p className="mm-jobad-note">
                  The form below is already filled from this job role and your profile — check
                  it, choose your CV or upload a new one, and continue.
                </p>
              </fieldset>
            )}
              <form onSubmit={onModeFormSubmit} noValidate>
                <div className="mm-jobad-grid">
                  {(mode === "coach" || isJob) && (
                    <>
                      <div>
                        <label className="mm-label" htmlFor="setup-name">
                          Your name
                        </label>
                        <input
                          id="setup-name"
                          className="mm-input"
                          value={name}
                          maxLength={120}
                          placeholder="Your name"
                          onChange={(e) => setName(e.target.value)}
                        />
                      </div>
                      {mode === "coach" && (
                      <div>
                        <label className="mm-label" htmlFor="setup-target-job">
                          Target job
                        </label>
                        <input
                          id="setup-target-job"
                          className="mm-input"
                          value={targetJob}
                          maxLength={120}
                          placeholder="e.g. Frontend Developer"
                          onChange={(e) => setTargetJob(e.target.value)}
                        />
                      </div>
                      )}
                      <div className="mm-jobad-wide">
                        <span className="mm-label">Your skills (from your profile)</span>
                        {profileSkills.length > 0 ? (
                          <p className="mm-skill-chips">
                            {profileSkills.map((s) => (
                              <span className="mm-skill-chip" key={s}>
                                {s}
                              </span>
                            ))}
                          </p>
                        ) : (
                          <p className="mm-jobad-note">
                            No skills saved in your profile yet — add them below, or in My
                            Profile.
                          </p>
                        )}
                        <label className="mm-label" htmlFor="setup-extra-skills">
                          Add extra skills for this session (optional, comma separated)
                        </label>
                        <input
                          id="setup-extra-skills"
                          className="mm-input"
                          value={extraSkills}
                          placeholder="e.g. React, TypeScript, REST APIs"
                          onChange={(e) => setExtraSkills(e.target.value)}
                        />
                      </div>
                    </>
                  )}
                  {hasJobForm && (
                    <>
                      <div>
                        <label className="mm-label" htmlFor="setup-job-title">
                          {isJob ? "Specific job you are practising for" : "Job title"}
                        </label>
                        <input
                          id="setup-job-title"
                          className="mm-input"
                          value={jobTitle}
                          maxLength={120}
                          placeholder="e.g. Frontend Developer"
                          onChange={(e) => setJobTitle(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="mm-label" htmlFor="setup-current-title">
                          {isJob ? "Current job title (optional, from your profile)" : "Current job title"}
                        </label>
                        <input
                          id="setup-current-title"
                          className="mm-input"
                          value={currentJobTitle}
                          maxLength={120}
                          placeholder="e.g. Student / Junior Developer"
                          onChange={(e) => setCurrentJobTitle(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="mm-label" htmlFor="setup-target-job">
                          {isJob
                            ? "Target job — what is this coaching for?"
                            : "Target job — what is this interview for?"}
                        </label>
                        <input
                          id="setup-target-job"
                          className="mm-input"
                          value={targetJob}
                          maxLength={120}
                          placeholder="e.g. Frontend Developer job"
                          onChange={(e) => setTargetJob(e.target.value)}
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
                          Paste the job description
                        </label>
                        <textarea
                          id="setup-description"
                          className="mm-input"
                          value={description}
                          maxLength={5000}
                          placeholder={
                            isJob
                              ? "Paste the full job description here. Sara will coach you from this description and your CV."
                              : "Paste the full job description here. Sara will interview you from this description, your CV and the required skills."
                          }
                          onChange={(e) => setDescription(e.target.value)}
                        />
                      </div>
                      <div className="mm-jobad-wide">
                        <label className="mm-label" htmlFor="setup-required-skills">
                          {isJob
                            ? "Skills this job needs (optional, comma separated)"
                            : "Required skills (comma separated)"}
                        </label>
                        <input
                          id="setup-required-skills"
                          className="mm-input"
                          value={requiredSkills}
                          placeholder="e.g. React, TypeScript, REST APIs"
                          onChange={(e) => setRequiredSkills(e.target.value)}
                        />
                      </div>
                    </>
                  )}

                  <div>
                    <label className="mm-label" htmlFor="setup-position-level">
                      Position / level you are preparing for
                    </label>
                    <select
                      id="setup-position-level"
                      className="mm-input"
                      value={positionLevel}
                      onChange={(e) => setPositionLevel(e.target.value as PositionLevel | "")}
                    >
                      <option value="">Choose position / level…</option>
                      {POSITION_LEVELS.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mm-label" htmlFor="setup-session-language">
                      Practice language — Sara replies in
                    </label>
                    <select
                      id="setup-session-language"
                      className="mm-input"
                      value={sessionLanguage}
                      onChange={(e) =>
                        setSessionLanguage(e.target.value as SessionLanguage | "")
                      }
                    >
                      <option value="">Choose language…</option>
                      {SESSION_LANGUAGES.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="mm-jobad-wide">
                    <span className="mm-label">
                      {isStrict
                        ? "Your updated CV / resume (required)"
                        : isJob
                          ? "Your CV (required) — upload a new one, or pick from Your resumes"
                          : "Your CV — upload a new one, or pick from Your resumes"}
                    </span>
                    {readyCvs.length > 0 || builderCvs.length > 0 ? (
                      <ul className="mm-cv-pick-list">
                        {readyCvs.map((cv) => (
                          <li key={`up-${cv.id}`}>
                            <label className="mm-cv-pick">
                              <input
                                type="radio"
                                name="setup-cv"
                                checked={cvId === cv.id}
                                onChange={() => pickCv(cv.id, cv.filename)}
                              />
                              <span>
                                <strong>{cv.filename}</strong>
                                <small>
                                  Saved resume · {fmtDate(cv.createdAt)}
                                  {cv.isDefault ? " · Default" : ""}
                                </small>
                              </span>
                            </label>
                          </li>
                        ))}
                        {builderCvs.map((cv) => {
                          const source = readyCvs.find((c) => c.id === cv.sourceCvId);
                          return (
                            <li key={`built-${cv.id}`}>
                              <label
                                className={`mm-cv-pick${source ? "" : " is-disabled"}`}
                              >
                                <input
                                  type="radio"
                                  name="setup-cv"
                                  disabled={!source}
                                  checked={!!source && cvId === source.id && cvName === cv.title}
                                  onChange={() => source && pickCv(source.id, cv.title)}
                                />
                                <span>
                                  <strong>{cv.title}</strong>
                                  <small>
                                    Built resume
                                    {source
                                      ? ` · uses your uploaded CV ${source.filename}`
                                      : " · upload its PDF/DOCX below to use it in a session"}
                                  </small>
                                </span>
                              </label>
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <p className="mm-jobad-note">
                        No saved resumes yet. Upload your CV below — it will also save under
                        Your resumes.
                      </p>
                    )}
                    <div className="mm-jobad-actions">
                      <button
                        type="button"
                        className="mm-btn mm-btn-ghost"
                        disabled={busy !== null}
                        onClick={() => fileRef.current?.click()}
                      >
                        {busy === "cv-upload"
                          ? `Uploading CV… ${uploadProgress ?? 0}%`
                          : "Upload CV from your laptop"}
                      </button>
                      <input
                        ref={fileRef}
                        type="file"
                        accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                        hidden
                        onChange={(e) => void onCvFile(e.target.files?.[0])}
                      />
                      {cvId !== null && (
                        <span className="mm-jobad-note">Selected: {cvName}</span>
                      )}
                    </div>
                    {uploadProgress !== null && (
                      <div className="mm-upload-progress" aria-hidden="true">
                        <i style={{ width: `${uploadProgress}%` }} />
                      </div>
                    )}
                  </div>
                </div>

                <div className="mm-jobad-actions">
                  <button type="submit" className="mm-btn" disabled={busy !== null}>
                    Continue to confirmation
                  </button>
                  <span className="mm-jobad-note">
                    Next you will confirm the session details and requirements, then Sara
                    starts on the Live Interview page.
                  </span>
                </div>
              </form>
          </section>
          <aside className="mm-dash-card mm-setup-about" aria-label={`About ${heading.label}`}>
            <h2>About {heading.label}</h2>
            <p className="mm-confirm-about">{heading.about}</p>
            <p className="mm-confirm-about">{heading.note}</p>
            <h3>How it goes</h3>
            <ul className="mm-confirm-agenda">
              {agenda.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <h3>What you need</h3>
            <ul className="mm-confirm-agenda">
              <li>
                Your CV ready — Sara asks from your CV
                {hasJobForm ? ", the job description and the skills for this job" : ""}.
              </li>
              <li>Internet connected for the whole session.</li>
              <li>A working microphone, or type your answers instead.</li>
              <li>Your language, confirmed on the next step before Sara starts.</li>
            </ul>
          </aside>
          </div>
        )}
      </div>
    </div>
  );
}
