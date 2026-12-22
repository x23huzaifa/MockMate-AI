/**
 * Live interview network calls.
 *
 * JSON calls go through lib/api.ts. Two documented exceptions use the
 * browser directly: the CV upload (XHR, for upload progress — same as
 * the CVs page) and the turn stream (fetch + ReadableStream reader,
 * because EventSource cannot POST a body). The live voice call has its
 * own WebSocket (lib/liveVoiceCall.ts).
 */
import { api, apiErrorMessage } from "./api";
import { parseSseBuffer, pickLatestReadyCv, type CvListItem, type TurnLanguage } from "./liveInterview";
import type { CoachMode, ModeSetup, SpeechNumbers, SpokenTiming } from "./interviewExtras";

export interface UploadedCv {
  id: number;
  status: "uploaded" | "processing" | "ready" | "failed";
  errorMessage: string | null;
  originalFilename: string;
}

export function uploadCv(file: File, onProgress: (p: number) => void): Promise<UploadedCv> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/v1/cvs");
    xhr.withCredentials = true;
    xhr.upload.addEventListener("progress", (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
      }
    });
    xhr.addEventListener("load", () => {
      let body: unknown = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        body = null;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve((body as { cv: UploadedCv }).cv);
      } else {
        reject(new Error(apiErrorMessage(body, xhr.status)));
      }
    });
    xhr.addEventListener("error", () => reject(new Error("Upload failed (network error).")));
    const form = new FormData();
    form.append("cv", file);
    xhr.send(form);
  });
}

/** Whether the live voice call is available (Gemini configured on the server). */
export function liveStatus() {
  return api<{ provider: "gemini" | "template"; model: string | null; live: boolean }>(
    "/api/v1/live-interview/status"
  );
}

/** Start a session with the chosen mode and (optional) job role.
 * Practice page extras: a pasted job ad and/or a practice focus are
 * saved with the session so Sara tailors her questions to them. */
export function startSession(
  cvId: number,
  coachMode: CoachMode = "coach",
  targetRole = "",
  inputMode: "voice" | "text" | "both" = "both",
  extras: { jobDescription?: string; practiceFocus?: string; setup?: ModeSetup | null } = {}
) {
  const setup = extras.setup ?? null;
  return api<{ sessionId: number; candidateName: string; coachMode: CoachMode; targetRole: string }>(
    "/api/v1/live-interview/sessions",
    {
      method: "POST",
      body: JSON.stringify({
        cvId,
        coachMode,
        targetRole,
        inputMode,
        jobDescription: setup?.jobDescription || extras.jobDescription || "",
        practiceFocus: setup?.focus || extras.practiceFocus || "",
        // Setup-form flow: the server enforces the required fields and
        // saves them with the session (migration 0024).
        ...(setup
          ? {
              setupFlow: true,
              // English Spoken reuses the 0024 columns: level in
              // positionLevel, topic in targetJob (no new migration).
              targetJob:
                setup.mode === "teach" ? (setup.englishTopic ?? "") : setup.targetJob,
              positionLevel:
                setup.mode === "teach" ? (setup.englishLevel ?? "") : setup.positionLevel,
              sessionLanguage: setup.mode === "teach" ? "english" : setup.language,
              sessionSkills: setup.skills,
              currentJobTitle: setup.currentJobTitle,
              company: setup.company,
            }
          : {}),
      }),
    }
  );
}

/** The skills read from one of his CVs (his own corrections win). */
export async function getCvSkills(cvId: number): Promise<string[]> {
  const d = await api<{ cv?: { parsedJson?: { skills?: string[] } | null; userCorrectedJson?: { skills?: string[] } | null } }>(
    `/api/v1/cvs/${cvId}`
  );
  const skills = d.cv?.userCorrectedJson?.skills ?? d.cv?.parsedJson?.skills ?? [];
  return Array.isArray(skills) ? skills.filter((x) => typeof x === "string") : [];
}

/** Saved turns of a session, to resume after a refresh (2026-11-29). */
export function getSession(sessionId: number) {
  return api<{
    sessionId: number;
    turns: Array<{ role: "interviewer" | "candidate"; content: string }>;
    coachMode: CoachMode;
    targetRole?: string;
    finished: boolean;
    full: boolean;
  }>(`/api/v1/live-interview/sessions/${sessionId}`);
}

export interface TurnHandlers {
  onMeta?: (meta: { provider: "gemini" | "template" }) => void;
  onDelta: (text: string) => void;
  onDone: (d: { ended: boolean; language: TurnLanguage; questionNumber: number }) => void;
  onError: (message: string, code: string, sessionClosed?: boolean) => void;
  /** The server replaced the reply (Hindi-script guard, 2026-11-29). */
  onReplace?: (text: string) => void;
}

/** POST one turn and read the SSE reply stream until done/error. */
export async function streamTurn(
  sessionId: number,
  body: { content: string; cvId: number; urduVoice: boolean },
  handlers: TurnHandlers,
  signal?: AbortSignal
): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`/api/v1/live-interview/sessions/${sessionId}/turn`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify(body),
      signal,
    });
  } catch {
    handlers.onError("Connection lost. Say your answer again in a moment.", "NETWORK");
    return;
  }
  if (!res.ok || !res.body) {
    let b: unknown = null;
    try {
      b = await res.json();
    } catch {
      b = null;
    }
    handlers.onError(apiErrorMessage(b, res.status), `HTTP_${res.status}`);
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finished = false;
  try {
    while (!finished) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const { frames, rest } = parseSseBuffer(buffer);
      buffer = rest;
      for (const f of frames) {
        const d = f.data as Record<string, unknown>;
        if (f.event === "meta") handlers.onMeta?.(d as { provider: "gemini" | "template" });
        else if (f.event === "delta") handlers.onDelta(String(d.text ?? ""));
        else if (f.event === "replace") handlers.onReplace?.(String(d.text ?? ""));
        else if (f.event === "done") {
          finished = true;
          handlers.onDone(d as { ended: boolean; language: TurnLanguage; questionNumber: number });
        } else if (f.event === "error") {
          finished = true;
          handlers.onError(String(d.error ?? "Error"), String(d.code ?? "AI_ERROR"), d.sessionClosed === true);
        }
      }
    }
  } catch {
    if (!finished) handlers.onError("Connection lost. Say your answer again in a moment.", "NETWORK");
    return;
  }
  if (!finished) handlers.onError("The reply was cut off. Say your answer again.", "CUT_OFF");
}

export interface AnswerFeedbackItem {
  n: number;
  question: string;
  answer: string;
  words: number;
  fillers: number;
  starScore: number;
  starMissing: string[];
  good: string;
  improve: string;
  betterLine?: string;
  source: "gemini" | "template";
}

export type SkillStatus = "on-cv" | "shown-in-interview" | "missing";

export interface FinishResult {
  targetRole: string;
  /** The mode the session ran in ("friend" = chat, no scores). */
  mode?: "coach" | "job" | "real" | "teach" | "friend";
  /** haveSkills / learnSkills: the role's core skills seen / not seen yet. */
  jobs: Array<{ title: string; reason: string; haveSkills: string[]; learnSkills: string[]; matchPercent?: number | null }>;
  /** tip: one concrete next step for a missing skill (AI analysis only). */
  skillGap: Array<{ skill: string; status: SkillStatus; tip?: string }>;
  provider: "gemini" | "template";
  disclaimer: string;
  /** Counted from the transcript text only (no audio). */
  speech?: SpeechNumbers;
  /** One entry per real answer (2026-11-29). */
  answerFeedback?: AnswerFeedbackItem[];
  /** English Spoken end guidance: weak areas + daily practice plan. */
  englishGuidance?: { weakAreas: string[]; plan: string[] };
  /** Real interview mode only: mistakes from his own English answers. */
  englishCheck?: {
    items: Array<{ kind: string; said: string; better: string; why: string }>;
    source: "gemini" | "template";
    checkedAnswers: number;
    skippedUrdu: number;
  };
  /** Session length in seconds, from the saved record (2026-12-21). */
  durationSeconds?: number | null;
  /** Saved row id (fix P0-2); null + saved=false when the save failed. */
  resultId?: number | null;
  saved?: boolean;
  /** "cv" = from the CV alone (no interview, never saved). */
  source?: "interview" | "cv";
}

/** One row of the "Past interviews" list. */
export interface PastResult {
  id: number;
  sessionId: number;
  targetRole: string;
  provider: "gemini" | "template";
  readiness: number | null;
  toLearn: number;
  topMatch: number | null;
  answerCount: number | null;
  createdAt: string;
}

export async function listPastResults(): Promise<PastResult[]> {
  const data = await api<{ results: PastResult[] }>("/api/v1/live-interview/results");
  return Array.isArray(data.results) ? data.results : [];
}

export function getPastResult(id: number) {
  return api<{ result: FinishResult; cvId: number | null; summary: PastResult }>(
    `/api/v1/live-interview/results/${id}`
  );
}

/**
 * The browser's wait for the end-screen analysis (fix 2026-11-29). The
 * server caps its Gemini call at 20 s (FINISH_AI_TOTAL_MS in
 * server/routes/liveInterview.ts) and then answers with the template, so
 * 60 s leaves plenty of room even on slow Wi-Fi.
 */
export const FINISH_CLIENT_TIMEOUT_MS = 60_000;

export function finishInterview(sessionId: number, cvId: number, timing?: SpokenTiming | null) {
  return api<FinishResult>(
    `/api/v1/live-interview/sessions/${sessionId}/finish`,
    { method: "POST", body: JSON.stringify(timing ? { cvId, timing } : { cvId }) },
    { timeoutMs: FINISH_CLIENT_TIMEOUT_MS }
  );
}

/** Jobs + skill gap from the CV alone, no interview (landing step 3). */
export function cvInsights(cvId: number) {
  return api<FinishResult>(
    "/api/v1/live-interview/cv-insights",
    { method: "POST", body: JSON.stringify({ cvId }) },
    { timeoutMs: FINISH_CLIENT_TIMEOUT_MS }
  );
}

/** Create a CV Builder document prefilled from the uploaded CV. */
export async function importToCvBuilder(cvId: number): Promise<number> {
  const data = await api<{ document: { id: number } }>(
    "/api/v1/cv-builder/import-from-cv",
    // reuse: open the document already filled from this CV (never overwrite).
    { method: "POST", body: JSON.stringify({ cvId, reuse: true }) }
  );
  return data.document.id;
}

/** Default CV if chosen + ready, else newest ready CV, or null. */
export async function latestReadyCv(): Promise<CvListItem | null> {
  const data = await api<{ cvs: CvListItem[]; defaultCvId?: number | null }>("/api/v1/cvs");
  return pickLatestReadyCv(
    Array.isArray(data.cvs) ? data.cvs : [],
    typeof data.defaultCvId === "number" ? data.defaultCvId : null
  );
}
