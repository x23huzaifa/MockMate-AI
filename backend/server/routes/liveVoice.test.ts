/**
 * Live voice call (WebSocket) tests.
 *
 * - Upgrade check: same-site Origin, login cookie, session + CV ownership.
 * - A real HTTP server + real `ws` client: refused and accepted upgrades.
 * - The call bridge with a fake Gemini Live session: mic audio forwarding,
 *   Sara's audio + captions, barge-in, saved transcript, ending, fallback
 *   and resumption. (Real voice with Google = laptop-only.)
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";

const db = {
  sessions: [] as Array<{ id: number; userId: number; title: string }>,
  cvs: [] as Array<Record<string, unknown>>,
  turns: [] as Array<{ sid: number; role: string; content: string }>,
  finished: [] as number[],
};

vi.mock("../lib/liveInterviewStore.js", () => ({
  findCv: async (id: number) => db.cvs.find((c) => c.id === id) ?? null,
  findSession: async (id: number) => db.sessions.find((s) => s.id === id) ?? null,
  createSession: async () => 1,
  listTurns: async (sid: number) =>
    db.turns.filter((t) => t.sid === sid).map((t, i) => ({ id: i + 1, role: t.role, content: t.content })),
  insertTurn: async (sid: number, role: string, content: string) => {
    db.turns.push({ sid, role, content });
    return db.turns.length;
  },
  deleteTurn: async () => undefined,
  isSessionFinished: async (sid: number) => db.finished.includes(sid),
  loadCandidateGoal: async () => "",
}));

vi.mock("../middleware/requireAuth.js", () => ({
  requireAuth: (_req: unknown, _res: unknown, next: () => void) => next(),
  authenticateToken: async (token: unknown) =>
    token === "good-token" ? { id: 1, role: "user" } : null,
}));

const liveMock = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("../ai/geminiLive.js", () => ({ openLiveSession: liveMock.open }));

import {
  LIVE_VOICE_PATH,
  attachLiveVoice,
  authorizeLiveUpgrade,
  LIVE_DROPPED_MESSAGE,
  callErrorMessage,
  cleanTypedAnswer,
  liveVoiceLimiter,
  readCookie,
  runLiveCall,
  type CallSocket,
} from "./liveVoice";
import { LIVE_ANSWER_MAX_LENGTH, LIVE_END_TOOL } from "../lib/liveInterview";

const CV = {
  id: 7,
  userId: 1,
  status: "ready",
  parsedJson: { name: "Muhammad Huzaifa", skills: ["React", "Node.js"], education: [] },
  userCorrectedJson: null,
};

function reset() {
  db.sessions = [
    { id: 5, userId: 1, title: "Live interview — Huzaifa" },
    { id: 6, userId: 2, title: "Live interview — Ali" },
  ];
  db.cvs = [CV, { ...CV, id: 8, status: "failed" }, { ...CV, id: 9, userId: 2 }];
  db.turns = [];
  liveVoiceLimiter.reset();
}

const okReq = (over: Partial<{ origin: string; cookie: string; url: string }> = {}) => ({
  url: over.url ?? `${LIVE_VOICE_PATH}?sessionId=5&cvId=7`,
  headers: {
    host: "localhost:3100",
    origin: over.origin ?? "http://localhost:3100",
    cookie: over.cookie ?? "theme=dark; mockmate_session=good-token",
  },
});

describe("readCookie", () => {
  it("reads one cookie from the raw header", () => {
    expect(readCookie("a=1; mockmate_session=abc%20d; b=2", "mockmate_session")).toBe("abc d");
    expect(readCookie("a=1", "mockmate_session")).toBeNull();
    expect(readCookie(undefined, "mockmate_session")).toBeNull();
  });
});

describe("authorizeLiveUpgrade (WS auth)", () => {
  beforeEach(reset);

  it("resume after refresh: carries the saved lines and the session's mode", async () => {
    const s = db.sessions.find((x) => x.id === 5)!;
    s.title = `${s.title} [real]`;
    db.turns.push({ sid: 5, role: "assistant", content: "Tell me about your project." }, { sid: 5, role: "user", content: "A job portal." });
    const r = await authorizeLiveUpgrade(okReq());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.coachMode).toBe("real");
      expect(r.value.priorTurns).toBe(2);
      expect(r.value.priorLines).toEqual(["Sara: Tell me about your project.", "Candidate: A job portal."]);
    }
  });

  it("accepts his own session + ready CV from this site", async () => {
    const r = await authorizeLiveUpgrade(okReq());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toMatchObject({ userId: 1, sessionId: 5, cv: { id: 7 } });
  });
  it("refuses another site or a missing Origin (403)", async () => {
    expect(await authorizeLiveUpgrade(okReq({ origin: "http://evil.example" }))).toEqual({ ok: false, status: 403 });
    const noOrigin = okReq();
    delete (noOrigin.headers as { origin?: string }).origin;
    expect(await authorizeLiveUpgrade(noOrigin)).toEqual({ ok: false, status: 403 });
  });
  it("refuses without a valid login cookie (401)", async () => {
    expect(await authorizeLiveUpgrade(okReq({ cookie: "theme=dark" }))).toEqual({ ok: false, status: 401 });
    expect(await authorizeLiveUpgrade(okReq({ cookie: "mockmate_session=forged" }))).toEqual({ ok: false, status: 401 });
  });
  it("refuses bad ids (400), someone else's session or CV (404), an unread CV (409)", async () => {
    expect(await authorizeLiveUpgrade(okReq({ url: `${LIVE_VOICE_PATH}?sessionId=x&cvId=7` }))).toEqual({ ok: false, status: 400 });
    expect(await authorizeLiveUpgrade(okReq({ url: `${LIVE_VOICE_PATH}?sessionId=6&cvId=7` }))).toEqual({ ok: false, status: 404 });
    expect(await authorizeLiveUpgrade(okReq({ url: `${LIVE_VOICE_PATH}?sessionId=5&cvId=9` }))).toEqual({ ok: false, status: 404 });
    expect(await authorizeLiveUpgrade(okReq({ url: `${LIVE_VOICE_PATH}?sessionId=5&cvId=8` }))).toEqual({ ok: false, status: 409 });
  });
  it("refuses a new call on a finished interview (409, fix 2026-11-29)", async () => {
    db.finished = [5];
    try {
      expect(await authorizeLiveUpgrade(okReq())).toEqual({ ok: false, status: 409 });
    } finally {
      db.finished = [];
    }
  });
});

// ---------------------------------------------------------------------------
// Fake Gemini Live session + fake browser socket
// ---------------------------------------------------------------------------

function fakeSession() {
  return {
    sendRealtimeInput: vi.fn(),
    sendClientContent: vi.fn(),
    sendToolResponse: vi.fn(),
    close: vi.fn(),
  };
}

type Opts = { onMessage: (m: any) => void; onClose: (r: string) => void; resumeHandle?: string };

function fakeSocket() {
  const handlers: Record<string, (...a: any[]) => void> = {};
  const sent: Array<string | Buffer> = [];
  const sock = {
    readyState: 1,
    send: vi.fn((d: string | Buffer) => sent.push(d)),
    close: vi.fn(() => {
      sock.readyState = 3;
    }),
    on: (ev: string, cb: (...a: any[]) => void) => {
      handlers[ev] = cb;
    },
  };
  const json = () => sent.filter((d) => typeof d === "string").map((d) => JSON.parse(d as string));
  const audio = () => sent.filter((d): d is Buffer => Buffer.isBuffer(d));
  return { sock: sock as unknown as CallSocket & { readyState: number }, raw: sock, handlers, json, audio };
}

const flush = () => new Promise((r) => setTimeout(r, 5));
const ctx = () => ({ userId: 1, sessionId: 5, cv: CV as never });

describe("runLiveCall (bridge to Gemini Live)", () => {
  beforeEach(reset);

  it("starts the call: ready, Sara greets first, mic audio goes to Gemini as 16 kHz PCM", async () => {
    const s = fakeSession();
    const openLive = vi.fn(async () => ({ session: s, model: "gemini-3.8-live" }));
    const b = fakeSocket();
    runLiveCall(b.sock, ctx(), { openLive, insertTurn: vi.fn(async () => 1), vad: "auto" });
    await flush();
    expect(b.json()[0]).toEqual({ type: "ready" });
    const cue = s.sendClientContent.mock.calls[0][0];
    expect(cue.turnComplete).toBe(true);
    expect(cue.turns[0].parts[0].text).toContain("Huzaifa");
    const pcm = Buffer.from([1, 2, 3, 4]);
    b.handlers.message(pcm, true);
    expect(s.sendRealtimeInput).toHaveBeenCalledWith({
      audio: { data: pcm.toString("base64"), mimeType: "audio/pcm;rate=16000" },
    });
    // The system instruction carries the Sara prompt and the CV.
    const sys = (openLive.mock.calls[0] as unknown as [{ systemInstruction: string }])[0].systemInstruction;
    expect(sys).toContain("You are Sara");
    expect(sys).toContain("React");
  });

  it("manual turn-taking (default): his speech is bracketed with activityStart/activityEnd; room noise is not sent", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const s = fakeSession();
      const openLive = vi.fn(async () => ({ session: s, model: "gemini-3.8-live" }));
      const b = fakeSocket();
      runLiveCall(b.sock, ctx(), { openLive, insertTurn: vi.fn(async () => 1) });
      await flush();
      const tone = (amp: number) => {
        const buf = Buffer.alloc(3200);
        for (let i = 0; i < 1600; i++) buf.writeInt16LE(Math.round(Math.sin(i / 8) * amp * 32767), i * 2);
        return buf;
      };
      for (let i = 0; i < 5; i++) b.handlers.message(tone(0.001), true);
      expect(s.sendRealtimeInput).not.toHaveBeenCalled();
      for (let i = 0; i < 6; i++) b.handlers.message(tone(0.3), true);
      const calls = s.sendRealtimeInput.mock.calls.map((c) => Object.keys(c[0])[0]);
      expect(calls[0]).toBe("activityStart");
      expect(calls.filter((k) => k === "audio").length).toBeGreaterThanOrEqual(6);
      expect(b.json()).toContainEqual({ type: "heard" });
      for (let i = 0; i < 12; i++) b.handlers.message(tone(0.001), true);
      const keys = s.sendRealtimeInput.mock.calls.map((c) => Object.keys(c[0])[0]);
      expect(keys.filter((k) => k === "activityEnd")).toHaveLength(1);
      expect(keys.indexOf("activityEnd")).toBeGreaterThan(keys.indexOf("activityStart"));
      expect(b.json()).toContainEqual({ type: "thinking" });
      // The config asked Google to switch its own VAD off.
      expect((openLive.mock.calls[0] as unknown as [{ vad: string }])[0].vad).toBe("manual");
      // No reply in 15 s → he is told, nothing breaks.
      await vi.advanceTimersByTimeAsync(15_100);
      expect(b.json().some((m) => m.type === "notice" && /longer than usual/.test(m.message))).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("forwards Sara's voice + captions, barge-in, and saves turns in order", async () => {
    const s = fakeSession();
    let o!: Opts;
    const openLive = vi.fn(async (opts: Opts) => {
      o = opts;
      return { session: s, model: "gemini-3.8-live" };
    });
    const b = fakeSocket();
    runLiveCall(b.sock, ctx(), { openLive: openLive as never, insertTurn: async (sid, role, content) => {
      db.turns.push({ sid, role, content });
      return 1;
    } });
    await flush();
    const voice = Buffer.from([9, 8, 7, 6]).toString("base64");
    o.onMessage({ serverContent: { modelTurn: { parts: [{ inlineData: { data: voice } }] }, outputTranscription: { text: "Hello Huzaifa," } } });
    o.onMessage({ serverContent: { outputTranscription: { text: " how are you?" } } });
    o.onMessage({ serverContent: { turnComplete: true } });
    o.onMessage({ serverContent: { inputTranscription: { text: "Main theek hoon," } } });
    o.onMessage({ serverContent: { inputTranscription: { text: " shukriya." } } });
    o.onMessage({ serverContent: { outputTranscription: { text: "Great, so tell" } } });
    o.onMessage({ serverContent: { interrupted: true } });
    await flush();
    expect(b.audio()[0]).toEqual(Buffer.from([9, 8, 7, 6]));
    expect(b.json()).toEqual(expect.arrayContaining([
      { type: "sara", text: "Hello Huzaifa," },
      { type: "you", text: "Main theek hoon," },
      { type: "interrupted" },
    ]));
    expect(db.turns).toEqual([
      { sid: 5, role: "assistant", content: "Hello Huzaifa, how are you?" },
      { sid: 5, role: "user", content: "Main theek hoon, shukriya." },
      { sid: 5, role: "assistant", content: "Great, so tell" },
    ]);
  });

  it("his Urdu heard in Hindi letters is shown + saved in Urdu letters", async () => {
    const s = fakeSession();
    let o!: Opts;
    const b = fakeSocket();
    runLiveCall(b.sock, ctx(), { openLive: (async (opts: Opts) => { o = opts; return { session: s, model: "m" }; }) as never, insertTurn: async (sid, role, content) => {
      db.turns.push({ sid, role, content });
      return 1;
    } });
    await flush();
    o.onMessage({ serverContent: { inputTranscription: { text: "मैं ने कंप्यूटर साइंस पढ़ी है" } } });
    o.onMessage({ serverContent: { outputTranscription: { text: "बहुत अच्छा" }, turnComplete: true } });
    await flush();
    expect(b.json()).toEqual(expect.arrayContaining([
      { type: "you", text: "میں نے کمپیوٹر سائنس پڑھی ہے" },
      { type: "sara", text: "بہت اچھا" },
    ]));
    expect(JSON.stringify(db.turns)).not.toMatch(/[\u0900-\u097F]/);
  });

  it("ends when Sara calls end_interview and her turn completes", async () => {
    const s = fakeSession();
    let o!: Opts;
    const b = fakeSocket();
    runLiveCall(b.sock, ctx(), {
      openLive: (async (opts: Opts) => {
        o = opts;
        return { session: s, model: "m" };
      }) as never,
      insertTurn: async () => 1,
    });
    await flush();
    o.onMessage({ toolCall: { functionCalls: [{ id: "c1", name: LIVE_END_TOOL }] } });
    expect(s.sendToolResponse).toHaveBeenCalledWith({
      functionResponses: [
        { id: "c1", name: LIVE_END_TOOL, response: expect.objectContaining({ status: "ok", retryable: false }) },
      ],
    });
    o.onMessage({ serverContent: { outputTranscription: { text: "Thank you, your results are ready." }, turnComplete: true } });
    await flush();
    expect(b.json().at(-1)).toEqual({ type: "ended" });
    expect(s.close).toHaveBeenCalled();
    expect(b.raw.close).toHaveBeenCalledWith(1000);
  });

  it("hang-up from the browser saves and ends", async () => {
    const s = fakeSession();
    let o!: Opts;
    const b = fakeSocket();
    runLiveCall(b.sock, ctx(), {
      openLive: (async (opts: Opts) => {
        o = opts;
        return { session: s, model: "m" };
      }) as never,
      insertTurn: async (sid, role, content) => {
        db.turns.push({ sid, role, content });
        return 1;
      },
    });
    await flush();
    o.onMessage({ serverContent: { inputTranscription: { text: "I have to go" } } });
    b.handlers.message(Buffer.from(JSON.stringify({ type: "end" })), false);
    await flush();
    expect(db.turns).toEqual([{ sid: 5, role: "user", content: "I have to go" }]);
    expect(b.json().at(-1)).toEqual({ type: "ended" });
  });

  it("connect failure → plain message + text fallback flag, key never logged", async () => {
    process.env.GEMINI_API_KEY = "AIzaSyTESTKEY1234567890abcdefghij";
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...a) => logs.push(a.join(" ")));
    const b = fakeSocket();
    runLiveCall(b.sock, ctx(), {
      openLive: async () => {
        throw new Error("401 API key not valid: AIzaSyTESTKEY1234567890abcdefghij");
      },
      insertTurn: async () => 1,
    });
    await flush();
    spy.mockRestore();
    delete process.env.GEMINI_API_KEY;
    expect(b.json()[0]).toEqual({
      type: "error",
      fallback: true,
      message: "The Gemini key could not be used for live voice. Continuing in simple voice mode.",
    });
    expect(logs.join("\n")).toContain("[live-api] connect failed");
    expect(logs.join("\n")).not.toContain("AIzaSyTESTKEY");
  });

  it("goAway → reconnects with the resumption handle and keeps talking", async () => {
    const s1 = fakeSession();
    const s2 = fakeSession();
    const calls: Opts[] = [];
    const b = fakeSocket();
    runLiveCall(b.sock, ctx(), {
      openLive: (async (opts: Opts) => {
        calls.push(opts);
        return { session: calls.length === 1 ? s1 : s2, model: "m" };
      }) as never,
      insertTurn: async () => 1,
      vad: "auto",
    });
    await flush();
    calls[0].onMessage({ sessionResumptionUpdate: { resumable: true, newHandle: "h-1" } });
    calls[0].onMessage({ goAway: { timeLeft: "30s" } });
    await flush();
    expect(calls[1].resumeHandle).toBe("h-1");
    expect(s1.close).toHaveBeenCalled();
    b.handlers.message(Buffer.from([1, 2]), true);
    expect(s2.sendRealtimeInput).toHaveBeenCalled();
    expect(b.json().some((m) => m.type === "error")).toBe(false);
  });

  it("a typed answer: saved as his turn after what was said, sent to Sara, echoed back", async () => {
    const s = fakeSession();
    let o!: Opts;
    const b = fakeSocket();
    runLiveCall(b.sock, ctx(), {
      openLive: (async (opts: Opts) => {
        o = opts;
        return { session: s, model: "m" };
      }) as never,
      insertTurn: async (sid, role, content) => {
        db.turns.push({ sid, role, content });
        return 1;
      },
    });
    await flush();
    o.onMessage({ serverContent: { outputTranscription: { text: "Tell me about React." } } });
    b.handlers.message(Buffer.from(JSON.stringify({ type: "text", text: "  I built a  dashboard in React. " })), false);
    await flush();
    expect(db.turns).toEqual([
      { sid: 5, role: "assistant", content: "Tell me about React." },
      { sid: 5, role: "user", content: "I built a dashboard in React." },
    ]);
    expect(s.sendClientContent).toHaveBeenLastCalledWith({
      turns: [{ role: "user", parts: [{ text: "I built a dashboard in React." }] }],
      turnComplete: true,
    });
    expect(b.json()).toContainEqual({ type: "typed", text: "I built a dashboard in React." });
  });

  it("typed answers: empty / non-text / too long are refused and never saved or sent", async () => {
    const s = fakeSession();
    const insertTurn = vi.fn(async () => 1);
    const b = fakeSocket();
    runLiveCall(b.sock, ctx(), { openLive: async () => ({ session: s, model: "m" }), insertTurn });
    await flush();
    const cueCalls = s.sendClientContent.mock.calls.length;
    for (const text of ["   ", 42, null, "x".repeat(LIVE_ANSWER_MAX_LENGTH + 1)]) {
      b.handlers.message(Buffer.from(JSON.stringify({ type: "text", text })), false);
    }
    await flush();
    expect(insertTurn).not.toHaveBeenCalled();
    expect(s.sendClientContent.mock.calls.length).toBe(cueCalls);
    expect(b.json()).toContainEqual({
      type: "notice",
      message: `A typed answer can be at most ${LIVE_ANSWER_MAX_LENGTH} characters.`,
    });
    expect(cleanTypedAnswer("x".repeat(LIVE_ANSWER_MAX_LENGTH))).toHaveLength(LIVE_ANSWER_MAX_LENGTH);
  });

  it("Google drops the call before any resumption handle → fresh session told the story so far", async () => {
    const s1 = fakeSession();
    const s2 = fakeSession();
    const calls: Opts[] = [];
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...a) => logs.push(a.join(" ")));
    const b = fakeSocket();
    runLiveCall(b.sock, ctx(), {
      openLive: (async (opts: Opts) => {
        calls.push(opts);
        return { session: calls.length === 1 ? s1 : s2, model: "m" };
      }) as never,
      insertTurn: async () => 1,
    });
    await flush();
    calls[0].onMessage({ serverContent: { outputTranscription: { text: "What is your final year project?" }, turnComplete: true } });
    calls[0].onMessage({ serverContent: { inputTranscription: { text: "It matches jobs to" } } });
    calls[0].onClose("code 1011: Internal error");
    await flush();
    spy.mockRestore();
    expect(calls).toHaveLength(2);
    expect(calls[1].resumeHandle).toBeUndefined();
    const recap = s2.sendClientContent.mock.calls[0][0].turns[0].parts[0].text as string;
    expect(recap).toContain("Do not greet again");
    expect(recap).toContain("Sara: What is your final year project?");
    expect(recap).toContain("Candidate: It matches jobs to");
    expect(b.json()).toEqual(expect.arrayContaining([{ type: "reconnecting" }]));
    expect(b.json().at(-1)).toEqual({ type: "ready" });
    expect(logs.join("\n")).toContain("[live-api] Google closed the connection (code 1011: Internal error)");
    // A late close from the old connection is ignored.
    calls[0].onClose("code 1000");
    await flush();
    expect(calls).toHaveLength(2);
    expect(b.json().some((m) => m.type === "error")).toBe(false);
  });

  it("gives up with the saved-answers message after LIVE_MAX_RECONNECTS drops", async () => {
    const calls: Opts[] = [];
    const b = fakeSocket();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    runLiveCall(b.sock, ctx(), {
      openLive: (async (opts: Opts) => {
        calls.push(opts);
        return { session: fakeSession(), model: "m" };
      }) as never,
      insertTurn: async () => 1,
    });
    await flush();
    for (let i = 0; i < 10 && b.json().at(-1)?.type !== "error"; i++) {
      calls.at(-1)!.onClose("code 1011");
      await flush();
    }
    vi.restoreAllMocks();
    expect(b.json().at(-1)).toEqual({ type: "error", message: LIVE_DROPPED_MESSAGE, fallback: false });
    expect(calls.length).toBe(5); // first + 4 reconnects
  });

  it("plain-words error messages", () => {
    expect(callErrorMessage(new Error("429 RESOURCE_EXHAUSTED"))).toContain("limit is used up");
    expect(callErrorMessage(new Error("socket hang up"))).toBe(
      "Live voice could not connect. Continuing in simple voice mode."
    );
  });
});

// ---------------------------------------------------------------------------
// Real server + real WebSocket client
// ---------------------------------------------------------------------------

describe("attachLiveVoice on a real HTTP server", () => {
  let server: http.Server;
  let base = "";
  beforeAll(async () => {
    server = http.createServer((_req, res) => res.end("ok"));
    attachLiveVoice(server);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    base = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.closeAllConnections();
    return new Promise<void>((r) => server.close(() => r()));
  });
  beforeEach(reset);

  const tryOpen = (headers: Record<string, string>, path = `${LIVE_VOICE_PATH}?sessionId=5&cvId=7`) =>
    new Promise<{ status?: number; open?: WebSocket; first?: Promise<string> }>((resolve) => {
      const ws = new WebSocket(`ws://${base}${path}`, { headers });
      const first = new Promise<string>((res) => ws.once("message", (d) => res(String(d))));
      ws.on("open", () => resolve({ open: ws, first }));
      ws.on("unexpected-response", (_req, res) => resolve({ status: res.statusCode }));
      ws.on("error", () => resolve({}));
    });

  it("refuses a request without the login cookie (401) and from another site (403)", async () => {
    expect((await tryOpen({ Origin: `http://${base}` })).status).toBe(401);
    expect((await tryOpen({ Origin: "http://evil.example", Cookie: "mockmate_session=good-token" })).status).toBe(403);
  });

  it("accepts his own call and sends 'ready' after Gemini connects", async () => {
    const s = fakeSession();
    liveMock.open.mockImplementationOnce(async () => ({ session: s, model: "gemini-3.8-live" }));
    const r = await tryOpen({ Origin: `http://${base}`, Cookie: "mockmate_session=good-token" });
    expect(r.open).toBeDefined();
    expect(JSON.parse(await r.first!)).toEqual({ type: "ready" });
    r.open!.close();
  });

  it("ignores other WebSocket paths", async () => {
    const r = await tryOpen({ Origin: `http://${base}` }, "/somewhere-else");
    expect(r.open).toBeUndefined();
  });
});
