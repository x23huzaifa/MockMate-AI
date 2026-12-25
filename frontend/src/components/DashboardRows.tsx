/**
 * Shared rows/types for the logged-in pages (dashboard home, History,
 * Resume). Data comes from GET /api/v1/profile — real rows only.
 */
import { Link } from "react-router-dom";
import {
  coachModeLabel,
  englishTopicLabel,
  positionLevelLabel,
  sessionLanguageLabel,
} from "../lib/interviewExtras";

export interface ProfileInterview {
  key: string;
  source: "live" | "text";
  sessionId: number;
  resultId: number | null;
  role: string;
  date: string | null;
  inputMode: "voice" | "text" | "both" | null;
  coachMode: string | null;
  positionLevel?: string | null;
  sessionLanguage?: string | null;
  targetJob?: string | null;
  score: number | null;
  status: "completed" | "in-progress";
  answerCount: number | null;
  /** Saved setup form for one-tap restart; null on older sessions. */
  restart?: {
    mode: string;
    role: string;
    targetJob: string | null;
    positionLevel: string | null;
    sessionLanguage: string | null;
    skills: string[];
    currentJobTitle: string | null;
    company: string | null;
    jobDescription: string | null;
    practiceFocus: string | null;
    cvId: number | null;
  } | null;
}

export interface UploadedCv {
  id: number;
  filename: string;
  status: string;
  fileSize: number;
  createdAt: string | null;
  isDefault: boolean;
  skills: string[];
}

export interface BuilderCv {
  id: number;
  title: string;
  template: string;
  targetRole: string;
  sourceCvId?: number | null;
  skills?: string[];
  createdAt: string | null;
  updatedAt: string | null;
}

export interface SavedJob {
  id: number;
  title: string;
  company: string;
  description: string;
  requiredSkills: string[];
  matchPercent: number | null;
  createdAt: string | null;
}

export function fmtDate(value: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function inputModeLabel(mode: ProfileInterview["inputMode"]): string {
  if (mode === "voice") return "Voice";
  if (mode === "text") return "Text";
  if (mode === "both") return "Voice + chat";
  return "Mode not recorded";
}

export function InterviewRow({ interview }: { interview: ProfileInterview }) {
  return (
    <li className="mm-profile-row">
      <div className="mm-profile-row-main">
        <strong>{interview.role}</strong>
        <span>
          {fmtDate(interview.date)} · {inputModeLabel(interview.inputMode)}
          {coachModeLabel(interview.coachMode) ? ` · ${coachModeLabel(interview.coachMode)}` : ""}
          {interview.coachMode === "teach" && englishTopicLabel(interview.targetJob)
            ? ` · ${englishTopicLabel(interview.targetJob)}`
            : ""}
          {positionLevelLabel(interview.positionLevel)
            ? ` · ${positionLevelLabel(interview.positionLevel)}`
            : ""}
          {sessionLanguageLabel(interview.sessionLanguage)
            ? ` · ${sessionLanguageLabel(interview.sessionLanguage)}`
            : ""}
          {interview.answerCount !== null ? ` · ${interview.answerCount} answers` : ""} ·{" "}
          {interview.status === "completed" ? "Completed" : "Unfinished"}
        </span>
      </div>
      <div
        className="mm-profile-score"
        aria-label={interview.score !== null ? `Score ${interview.score} percent` : "No score yet"}
      >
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
