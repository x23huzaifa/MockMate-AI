/**
 * Live voice call — WebSocket at /api/v1/live-interview/voice
 *   ?sessionId=<live session id>&cvId=<cv id>
 *
 * Why a WebSocket: a voice call streams audio both ways at the same time;
 * plain HTTP requests cannot do that. The `ws` package is the standard
 * Node WebSocket server (it was already in the lockfile, used inside
 * @google/genai); Express itself has no WebSocket support.
 *
 * Path of one call:
 *   browser mic → 16 kHz PCM (binary frames) → THIS server →
 *   Gemini Live (server-side key) → Sara's 24 kHz voice (binary frames) +
 *   live captions (JSON) → browser speakers.
 *
 * Security: the upgrade is accepted only from this site's own pages
 * (Origin = Host), with a valid login cookie (same check as requireAuth),
 * for a live session and a parsed CV that belong to that user. The Gemini
 * key stays on the server.
 *
 * Messages to the browser: binary = Sara's audio; JSON =
 *   {type:"heard"} (his speech started) {type:"thinking"} (he stopped; Sara's turn)
 *   {type:"ready"} {type:"you",text} {type:"sara",text} {type:"interrupted"}
 *   {type:"typed",text} (his typed answer, accepted) {type:"reconnecting"}
 *   {type:"notice",message}
 *   {type:"ended"} {type:"error",message,fallback?}
 * Messages from the browser: binary = mic audio; JSON {type:"text",text} =
 *   a typed answer; JSON {type:"end"} = hang up.
 *
 * Dropped connections (laptop 2026-11-22: one call dropped mid-answer):
 * Google sometimes closes a Live connection (e.g. code 1011 "internal
 * error"). The server then reconnects on its own — with the resumption
 * handle when it has one, otherwise as a fresh session that is told the
 * conversation so far — up to LIVE_MAX_RECONNECTS times per call.
 *
 * Both sides' words are saved as interview turns (same tables as the text
 * path), so the end screen — jobs, skill gap — works from the transcript.
 */
import { devanagariToUrdu } from "../../../shared/urduScript.js";
import type { IncomingMessage, Server } from "node:http";
import { STATUS_CODES } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer } from "ws";
import type { LiveServerMessage } from "@google/genai";
import { SESSION_COOKIE } from "../lib/auth.js";
import { authenticateToken } from "../middleware/requireAuth.js";
import { createRateLimiter } from "../lib/rateLimit.js";
import { buildCvSkillsMatrix } from "../ai/evaluationService.js";
import { openLiveSession, type LiveSessionLike } from "../ai/geminiLive.js";
import { SpeechGate, liveVadMode, type LiveVadMode } from "../ai/speechGate.js";
import {
  LIVE_END_TOOL,
  LIVE_WRAP_UP_CUE,
  TranscriptCollector,
  buildInterviewTopics,
  LIVE_ANSWER_MAX_LENGTH,
  buildLiveSystemInstruction,
  candidateFirstName,
  coachModeFromTitle,
  setupOfSession,
  targetRoleFromTitle,
  type CoachMode,
  liveOpeningCue,
  liveRecapCue,
} from "../lib/liveInterview.js";
import * as store from "../lib/liveInterviewStore.js";
import { cvFieldsOf, describeTurnError, ownedReadyCv, ownedSession, sessionFinished } from "./liveInterview.js";
import type { Cv } from "../../drizzle/schema.js";

export const LIVE_VOICE_PATH = "/api/v1/live-interview/voice";
/** Sara is asked to wrap up after this long… */
export const LIVE_WRAP_UP_AFTER_MS = 18 * 60 * 1000;
/** …and the call is ended for sure after this long. */
export const LIVE_HARD_STOP_MS = 22 * 60 * 1000;
/** Reconnects allowed per call (Google closes a connection every ~10 min). */
export const LIVE_MAX_RECONNECTS = 4;
/** One mic chunk is ~100 ms (3.2 KB); anything far bigger is refused. */
export const LIVE_MAX_AUDIO_FRAME = 64 * 1024;
/** Defends the database against a stuck loop. */
export const LIVE_MAX_SAVED_TURNS = 300;
/** Lines of the conversation kept in memory for a fresh reconnect. */
export const LIVE_RECAP_LINES = 20;

/** No word from Sara this long after he finished speaking → tell him. */
export const LIVE_THINKING_TIMEOUT_MS = 15_000;
export const LIVE_SLOW_MESSAGE =
  "Sara is taking longer than usual — keep waiting, say it again, or type your answer.";

/** 20 live calls per hour per user. */
export const liveVoiceLimiter = createRateLimiter(20, 60 * 60 * 1000);

// ---------------------------------------------------------------------------
// Upgrade check (who may open a call)
// ---------------------------------------------------------------------------

/** Value of one cookie from a raw Cookie header (no cookie-parser here). */
export function readCookie(header: string | undefined, name: string): string | null {
  for (const part of (header ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at < 0 || part.slice(0, at).trim() !== name) continue;
    const raw = part.slice(at + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

function positiveInt(raw: string | null): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export interface CallContext {
  userId: number;
  sessionId: number;
  cv: Cv;
  /**
   * The last lines already saved in this session (fix 2026-11-29: resume
   * after a page refresh). Empty for a new interview.
   */
  priorLines?: string[];
  /** How many turns the session already has (counts toward the save cap). */
  priorTurns?: number;
  /** Coach mode / real interview chosen on the start screen. */
  coachMode?: CoachMode;
  jobDescription?: string | null;
  practiceFocus?: string | null;
  /** Saved My Profile goal line for Sara ("" = none saved). */
  candidateGoal?: string;
  /** Job role picked on the start screen ("" = none). */
  targetRole?: string;
  /** Coaching / Real Interview setup-form data (migration 0024). */
  setup?: ReturnType<typeof setupOfSession> | null;
}

export interface UpgradeDeps {
  authenticate: typeof authenticateToken;
  findSession: typeof ownedSession;
  findCv: typeof ownedReadyCv;
  /** Optional so older callers/tests keep working; real deps always set it. */
  isFinished?: typeof sessionFinished;
  /** Optional: saved turns, to resume a refreshed interview. */
  listTurns?: typeof store.listTurns;
  /** Optional: saved My Profile goal line for Sara. */
  loadCandidateGoal?: typeof store.loadCandidateGoal;
}

const realDeps: UpgradeDeps = {
  authenticate: authenticateToken,
  findSession: ownedSession,
  findCv: ownedReadyCv,
  isFinished: sessionFinished,
  listTurns: store.listTurns,
  loadCandidateGoal: store.loadCandidateGoal,
};

/**
 * Decide whether this upgrade request may open a live call. Returns the
 * call context, or the HTTP status to refuse with.
 */
export async function authorizeLiveUpgrade(
  req: Pick<IncomingMessage, "headers" | "url">,
  deps: UpgradeDeps = realDeps
): Promise<{ ok: true; value: CallContext } | { ok: false; status: number }> {
  // Cross-site pages could otherwise open a call with his cookie.
  const host = (req.headers.host ?? "").toLowerCase();
  let originHost = "";
  try {
    originHost = new URL(req.headers.origin ?? "").host.toLowerCase();
  } catch {
    originHost = "";
  }
  if (!host || originHost !== host) return { ok: false, status: 403 };

  const user = await deps.authenticate(readCookie(req.headers.cookie, SESSION_COOKIE));
  if (!user) return { ok: false, status: 401 };

  const url = new URL(req.url ?? "/", "http://localhost");
  const sessionId = positiveInt(url.searchParams.get("sessionId"));
  const cvId = positiveInt(url.searchParams.get("cvId"));
  if (!sessionId || !cvId) return { ok: false, status: 400 };

  const session = await deps.findSession(sessionId, user.id);
  const cv = await deps.findCv(cvId, user.id);
  if (!session || !cv) return { ok: false, status: 404 };
  if (cv.status !== "ready") return { ok: false, status: 409 };
  // Fix 2026-11-29: a finished interview (result saved) takes no new call.
  if (deps.isFinished && (await deps.isFinished(sessionId))) return { ok: false, status: 409 };

  const key = `live-voice:${user.id}`;
  if (liveVoiceLimiter.isLimited(key)) return { ok: false, status: 429 };
  liveVoiceLimiter.record(key);
  const prior = deps.listTurns ? await deps.listTurns(sessionId) : [];
  const priorLines = prior
    .slice(-LIVE_RECAP_LINES)
    .map((t) => `${t.role === "assistant" ? "Sara" : "Candidate"}: ${t.content.slice(0, 300)}`);
  return {
    ok: true,
    value: { userId: user.id, sessionId, cv, priorLines, priorTurns: prior.length, coachMode: coachModeFromTitle(session.title), targetRole: targetRoleFromTitle(session.title), jobDescription: session.jobDescription, practiceFocus: session.practiceFocus, candidateGoal: deps.loadCandidateGoal ? await deps.loadCandidateGoal(user.id) : "", setup: setupOfSession(session) },
  };
}

// ---------------------------------------------------------------------------
// One call (bridge between the browser socket and Gemini Live)
// ---------------------------------------------------------------------------

/** The parts of a `ws` WebSocket a call uses (tests pass a fake). */
export interface CallSocket {
  readonly readyState: number;
  send(data: string | Buffer): void;
  close(code?: number, reason?: string): void;
  on(event: "message", cb: (data: Buffer, isBinary: boolean) => void): unknown;
  on(event: "close", cb: (code?: number) => void): unknown;
}

export interface CallDeps {
  openLive: typeof openLiveSession;
  insertTurn: typeof store.insertTurn;
  /** Who marks his turns (default: LIVE_VAD env, "manual"). */
  vad?: LiveVadMode;
}

const OPEN = 1;

function log(line: string): void {
  console.log(`[live-api] ${line}`);
}

/**
 * Text into the live call (opening cue, wrap-up cue, typed answers) as one
 * complete user turn. This is the call the 2026-11-22 pilot proved on
 * gemini-3.8-live; turnComplete also stops Sara if she is still talking.
 */
function sendText(s: LiveSessionLike, text: string): void {
  s.sendClientContent({ turns: [{ role: "user", parts: [{ text }] }], turnComplete: true });
}

/** A typed answer, cleaned; null when empty or too long. */
export function cleanTypedAnswer(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.replace(/\s+/g, " ").trim();
  return text && text.length <= LIVE_ANSWER_MAX_LENGTH ? text : null;
}

/** Plain-words message for a call that could not start or dropped. */
export function callErrorMessage(err: unknown): string {
  const m = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (m.includes("quota") || m.includes("resource_exhausted") || m.includes("429")) {
    return "The free Gemini voice limit is used up for now. Continuing in simple voice mode.";
  }
  if (m.includes("api key") || m.includes("permission") || m.includes("not configured")) {
    return "The Gemini key could not be used for live voice. Continuing in simple voice mode.";
  }
  return "Live voice could not connect. Continuing in simple voice mode.";
}

/** Shown when the live call cannot be kept alive; the page carries on in simple voice mode. */
export const LIVE_DROPPED_MESSAGE =
  "The live call dropped. Your answers so far are saved — press the red button to see your results.";

export function runLiveCall(
  ws: CallSocket,
  ctx: CallContext,
  deps: CallDeps = { openLive: openLiveSession, insertTurn: store.insertTurn }
): void {
  const fields = cvFieldsOf(ctx.cv);
  const name = candidateFirstName(fields);
  const systemInstruction = buildLiveSystemInstruction({
    candidateName: name,
    cvMatrix: buildCvSkillsMatrix(fields),
    topics: buildInterviewTopics(fields),
    coachMode: ctx.coachMode ?? "coach",
    targetRole: ctx.targetRole,
    jobDescription: ctx.jobDescription,
    practiceFocus: ctx.practiceFocus,
    candidateGoal: ctx.candidateGoal,
    setup: ctx.setup ?? null,
  });
  const transcript = new TranscriptCollector();
  const vad: LiveVadMode = deps.vad ?? liveVadMode();
  const gate = new SpeechGate();
  let thinkingTimer: ReturnType<typeof setTimeout> | null = null;
  const clearThinking = () => {
    if (thinkingTimer) clearTimeout(thinkingTimer);
    thinkingTimer = null;
  };
  let session: LiveSessionLike | null = null;
  /** Bumped on every (re)connect; events from an older connection are ignored. */
  let generation = 0;
  /** The last few lines, for a fresh reconnect without a resumption handle. */
  const recent: string[] = [...(ctx.priorLines ?? [])];
  let resumeHandle: string | undefined;
  let reconnecting = false;
  let reconnects = 0;
  let endRequested = false;
  let closed = false;
  let savedTurns = ctx.priorTurns ?? 0;
  let saving: Promise<void> = Promise.resolve();
  const timers: Array<ReturnType<typeof setTimeout>> = [];

  const sendJson = (o: Record<string, unknown>) => {
    if (ws.readyState === OPEN) ws.send(JSON.stringify(o));
  };

  /** Save finished turns in order (candidate before Sara). */
  const saveTurns = () => {
    for (const t of transcript.flush()) {
      if (savedTurns >= LIVE_MAX_SAVED_TURNS) break;
      savedTurns += 1;
      const role = t.role === "interviewer" ? "assistant" : "user";
      recent.push(`${role === "assistant" ? "Sara" : "Candidate"}: ${t.content.slice(0, 300)}`);
      if (recent.length > LIVE_RECAP_LINES) recent.shift();
      saving = saving
        .then(() => deps.insertTurn(ctx.sessionId, role, t.content))
        .then(
          () => undefined,
          (err) => log(`saving a turn failed: ${describeTurnError(err)}`)
        );
    }
    return saving;
  };

  /** End the call: save, tell the browser, close both sides. */
  const finish = (kind: "ended" | "error", message?: string, fallback = false) => {
    if (closed) return;
    closed = true;
    timers.forEach(clearTimeout);
    clearThinking();
    try {
      session?.close();
    } catch {
      /* already closed */
    }
    session = null;
    void saveTurns().then(() => {
      if (kind === "ended") sendJson({ type: "ended" });
      else sendJson({ type: "error", message, fallback });
      if (ws.readyState === OPEN) ws.close(1000);
    });
  };

  const onMessage = (msg: LiveServerMessage) => {
    if (closed) return;
    const upd = msg.sessionResumptionUpdate;
    if (upd?.resumable && upd.newHandle) resumeHandle = upd.newHandle;
    if (msg.goAway) {
      log(`Google will close this connection soon (${msg.goAway.timeLeft ?? "?"}); reconnecting`);
      void reconnect();
    }
    for (const call of msg.toolCall?.functionCalls ?? []) {
      if (call.name !== LIVE_END_TOOL) continue;
      endRequested = true;
      try {
        // 3.8 Live wants status fields in every tool response.
        session?.sendToolResponse({
          functionResponses: [
            {
              id: call.id,
              name: call.name,
              response: { status: "ok", retryable: false, message: "Interview ended; results are being prepared." },
            },
          ],
        });
      } catch {
        /* the call is ending anyway */
      }
      // Her goodbye may still be streaming; end for sure shortly after.
      timers.push(setTimeout(() => finish("ended"), 10_000));
    }
    const sc = msg.serverContent;
    if (!sc) return;
    for (const part of sc.modelTurn?.parts ?? []) {
      const data = part.inlineData?.data;
      if (!data) continue;
      clearThinking();
      gate.saraSpeaking = true;
      if (ws.readyState === OPEN) ws.send(Buffer.from(data, "base64"));
    }
    // Urdu fix (2026-11-29): speech-to-text sometimes writes his Urdu in
    // Hindi letters. Turn them into Urdu letters BEFORE showing + saving.
    if (sc.inputTranscription?.text) {
      const heard = devanagariToUrdu(sc.inputTranscription.text);
      transcript.addCandidate(heard);
      sendJson({ type: "you", text: heard });
    }
    if (sc.outputTranscription?.text) {
      clearThinking();
      const said = devanagariToUrdu(sc.outputTranscription.text);
      transcript.addInterviewer(said);
      sendJson({ type: "sara", text: said });
    }
    if (sc.interrupted || sc.turnComplete) gate.saraSpeaking = false;
    if (sc.interrupted) {
      // He started talking over Sara: the browser stops her voice now.
      sendJson({ type: "interrupted" });
      void saveTurns();
    }
    if (sc.turnComplete) {
      void saveTurns();
      if (endRequested) finish("ended");
    }
  };

  const onGoogleClose = (reason: string) => {
    if (closed || reconnecting) return;
    log(`Google closed the connection (${reason})`);
    if (reconnects < LIVE_MAX_RECONNECTS) {
      void reconnect();
      return;
    }
    log(`giving up after ${reconnects} reconnects`);
    finish("error", LIVE_DROPPED_MESSAGE);
  };

  /** Open a connection; its events count only while it is the newest one. */
  const open = (handle?: string) => {
    const gen = ++generation;
    return deps.openLive({
      systemInstruction,
      vad,
      resumeHandle: handle,
      onMessage: (msg) => {
        if (gen === generation) onMessage(msg);
      },
      onClose: (reason) => {
        if (gen === generation) onGoogleClose(reason);
      },
    });
  };

  /**
   * Keep the call alive: resume with the handle when there is one; if that
   * fails (or there is none yet), start fresh and tell Sara what was said.
   */
  async function reconnect(): Promise<void> {
    if (reconnecting || closed || reconnects >= LIVE_MAX_RECONNECTS) return;
    reconnecting = true;
    reconnects += 1;
    gate.flush(); // an answer half-sent to the old connection is dropped
    gate.saraSpeaking = false;
    clearThinking();
    sendJson({ type: "reconnecting" });
    const old = session;
    try {
      let next: Awaited<ReturnType<typeof open>> | null = null;
      if (resumeHandle) {
        try {
          next = await open(resumeHandle);
        } catch (err) {
          log(`resume failed (${describeTurnError(err)}); starting fresh with the conversation so far`);
          resumeHandle = undefined;
        }
      }
      const fresh = next === null;
      if (!next) {
        await saveTurns();
        next = await open();
      }
      if (closed) {
        next.session.close();
        return;
      }
      session = next.session;
      try {
        old?.close();
      } catch {
        /* already closed */
      }
      if (fresh) sendText(next.session, liveRecapCue(recent));
      log(`${fresh ? "reconnected (fresh)" : "resumed the session"} on ${next.model}`);
      sendJson({ type: "ready" });
    } catch (err) {
      log(`reconnect failed: ${describeTurnError(err)}`);
      finish("error", LIVE_DROPPED_MESSAGE);
    } finally {
      reconnecting = false;
    }
  }

  const sendAudio = (s: LiveSessionLike, chunk: Buffer) => {
    try {
      s.sendRealtimeInput({ audio: { data: chunk.toString("base64"), mimeType: "audio/pcm;rate=16000" } });
    } catch {
      /* the close handler reports a dead session */
    }
  };

  /**
   * Manual turn-taking: his speech is bracketed with activityStart /
   * activityEnd, so Gemini knows exactly when to answer.
   */
  const onMicChunk = (s: LiveSessionLike, chunk: Buffer) => {
    for (const ev of gate.push(chunk)) {
      try {
        if (ev.type === "start") {
          clearThinking();
          s.sendRealtimeInput({ activityStart: {} });
          for (const c of ev.preroll) sendAudio(s, c);
          sendJson({ type: "heard" });
        } else if (ev.type === "audio") {
          sendAudio(s, ev.chunk);
        } else {
          s.sendRealtimeInput({ activityEnd: {} });
          log(`heard ${(ev.durationMs / 1000).toFixed(1)} s of speech (${ev.reason}) — Sara's turn`);
          sendJson({ type: "thinking" });
          clearThinking();
          thinkingTimer = setTimeout(() => {
            thinkingTimer = null;
            log(`no reply from Sara ${LIVE_THINKING_TIMEOUT_MS / 1000} s after his answer`);
            sendJson({ type: "notice", message: LIVE_SLOW_MESSAGE });
          }, LIVE_THINKING_TIMEOUT_MS);
        }
      } catch {
        /* the close handler reports a dead session */
      }
    }
  };

  /** A typed answer: saved like a spoken one and sent to Sara as text. */
  const onTyped = (raw: unknown) => {
    const cleaned = cleanTypedAnswer(raw);
    const text = cleaned === null ? null : devanagariToUrdu(cleaned);
    if (!text) {
      if (typeof raw === "string" && raw.trim()) {
        sendJson({ type: "notice", message: `A typed answer can be at most ${LIVE_ANSWER_MAX_LENGTH} characters.` });
      }
      return;
    }
    if (!session || reconnecting) {
      sendJson({ type: "notice", message: "Reconnecting — send that again in a moment." });
      return;
    }
    void saveTurns(); // whatever was said before comes first
    transcript.addCandidate(text);
    void saveTurns();
    sendJson({ type: "typed", text });
    try {
      sendText(session, text);
    } catch {
      /* the close handler reports a dead session */
    }
  };

  ws.on("message", (data, isBinary) => {
    if (closed) return;
    if (isBinary) {
      // Mic audio: dropped while reconnecting (a fraction of a second).
      if (!session || reconnecting || data.length > LIVE_MAX_AUDIO_FRAME) return;
      if (vad === "auto") {
        sendAudio(session, data);
        return;
      }
      onMicChunk(session, data);
      return;
    }
    let m: { type?: unknown; text?: unknown } = {};
    try {
      m = JSON.parse(data.toString("utf8")) as { type?: unknown; text?: unknown };
    } catch {
      return;
    }
    if (m.type === "text") onTyped(m.text);
    else if (m.type === "end") finish("ended");
  });

  ws.on("close", (code) => {
    if (closed) return;
    log(`the browser closed the call (code ${code ?? "?"})`);
    finish("ended");
  });

  open().then(
    ({ session: s, model }) => {
      if (closed) {
        s.close();
        return;
      }
      session = s;
      log(`call started for session ${ctx.sessionId} on ${model}`);
      sendJson({ type: "ready" });
      // A resumed interview (page refresh) carries on instead of greeting again.
      sendText(s, recent.length > 0 ? liveRecapCue(recent) : liveOpeningCue(name));
      timers.push(
        setTimeout(() => {
          try {
            if (session) sendText(session, LIVE_WRAP_UP_CUE);
          } catch {
            /* closing */
          }
        }, LIVE_WRAP_UP_AFTER_MS),
        setTimeout(() => finish("ended"), LIVE_HARD_STOP_MS)
      );
    },
    (err) => {
      log(`connect failed: ${describeTurnError(err)}`);
      finish("error", callErrorMessage(err), true);
    }
  );
}

// ---------------------------------------------------------------------------
// Wiring into the HTTP server
// ---------------------------------------------------------------------------

function refuse(socket: Duplex, status: number): void {
  socket.write(`HTTP/1.1 ${status} ${STATUS_CODES[status] ?? ""}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

/** Accept live-call upgrades on the app's HTTP server (same port 3100). */
export function attachLiveVoice(server: Server): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: LIVE_MAX_AUDIO_FRAME });
  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    if (path !== LIVE_VOICE_PATH) {
      socket.destroy();
      return;
    }
    authorizeLiveUpgrade(req).then(
      (r) => {
        if (!r.ok) {
          refuse(socket, r.status);
          return;
        }
        wss.handleUpgrade(req, socket, head, (ws) => runLiveCall(ws, r.value));
      },
      (err) => {
        log(`upgrade check failed: ${describeTurnError(err)}`);
        refuse(socket, 500);
      }
    );
  });
}
