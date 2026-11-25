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

export function startSession(cvId: number) {
  return api<{ sessionId: number; candidateName: string }>(
    "/api/v1/live-interview/sessions",
    { method: "POST", body: JSON.stringify({ cvId }) }
  );
}

export interface TurnHandlers {
  onMeta?: (meta: { provider: "gemini" | "template" }) => void;
  onDelta: (text: string) => void;
  onDone: (d: { ended: boolean; language: TurnLanguage; questionNumber: number }) => void;
  onError: (message: string, code: string) => void;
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
        else if (f.event === "done") {
          finished = true;
          handlers.onDone(d as { ended: boolean; language: TurnLanguage; questionNumber: number });
        } else if (f.event === "error") {
          finished = true;
          handlers.onError(String(d.error ?? "Error"), String(d.code ?? "AI_ERROR"));
        }
      }
    }
  } catch {
    if (!finished) handlers.onError("Connection lost. Say your answer again in a moment.", "NETWORK");
    return;
  }
  if (!finished) handlers.onError("The reply was cut off. Say your answer again.", "CUT_OFF");
}

export type SkillStatus = "on-cv" | "shown-in-interview" | "missing";

export interface FinishResult {
  targetRole: string;
  /** haveSkills / learnSkills: the role's core skills seen / not seen yet. */
  jobs: Array<{ title: string; reason: string; haveSkills: string[]; learnSkills: string[] }>;
  /** tip: one concrete next step for a missing skill (AI analysis only). */
  skillGap: Array<{ skill: string; status: SkillStatus; tip?: string }>;
  provider: "gemini" | "template";
  disclaimer: string;
}

export function finishInterview(sessionId: number, cvId: number) {
  return api<FinishResult>(`/api/v1/live-interview/sessions/${sessionId}/finish`, {
    method: "POST",
    body: JSON.stringify({ cvId }),
  });
}

/** Create a CV Builder document prefilled from the uploaded CV. */
export async function importToCvBuilder(cvId: number): Promise<number> {
  const data = await api<{ document: { id: number } }>(
    "/api/v1/cv-builder/import-from-cv",
    { method: "POST", body: JSON.stringify({ cvId }) }
  );
  return data.document.id;
}

/** The newest CV of this account that parsed OK, or null (fix 2026-11-21). */
export async function latestReadyCv(): Promise<CvListItem | null> {
  const data = await api<{ cvs: CvListItem[] }>("/api/v1/cvs");
  return pickLatestReadyCv(Array.isArray(data.cvs) ? data.cvs : []);
}
