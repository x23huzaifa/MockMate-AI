/**
 * Tests for the live interview routes (server/routes/liveInterview.ts).
 *
 * Faked: the store (no MySQL), requireAuth (req.__testUser), the Gemini
 * provider (no network) and the Gemini on/off switch. Real: the router,
 * ownership gates, validation, SSE framing, end-marker filtering, the
 * candidate-turn rollback, the template fallback and the finish payload.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = {
  cvs: [] as Record<string, any>[],
  sessions: [] as Record<string, any>[],
  turns: [] as Record<string, any>[],
  nextSession: 1,
  nextTurn: 1,
};

vi.mock("../lib/liveInterviewStore.js", () => ({
  findCv: async (id: number) => db.cvs.find((c) => c.id === id) ?? null,
  createSession: async (userId: number, title: string) => {
    const id = db.nextSession++;
    db.sessions.push({ id, userId, title });
    return id;
  },
  findSession: async (id: number) => db.sessions.find((s) => s.id === id) ?? null,
  listTurns: async (sid: number) =>
    db.turns.filter((t) => t.conversationId === sid).map((t) => ({ role: t.role, content: t.content })),
  insertTurn: async (sid: number, role: string, content: string) => {
    const id = db.nextTurn++;
    db.turns.push({ id, conversationId: sid, role, content });
    return id;
  },
  deleteTurn: async (id: number) => {
    db.turns = db.turns.filter((t) => t.id !== id);
  },
}));

vi.mock("../middleware/requireAuth.js", () => ({
  requireAuth: (req: any, res: any, next: any) => {
    if (!req.__testUser) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    req.user = req.__testUser;
    next();
  },
}));

let geminiOn = false;
vi.mock("../ai/config.js", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  return {
    ...real,
    isGeminiConfigured: () => geminiOn,
    resolveAiConfig: () => ({ provider: "gemini", model: "gemini-3.8-flash", apiKey: "x" }),
  };
});

const mockStream = vi.fn();
const mockGap = vi.fn();
vi.mock("../ai/liveInterviewProvider.js", () => ({
  streamInterviewerReply: (...a: any[]) => mockStream(...a),
  analyzeSkillGapRaw: (...a: any[]) => mockGap(...a),
}));

import router, {
  classifySkills,
  describeTurnError,
  liveInterviewLimiter,
  turnErrorMessage,
} from "./liveInterview.js";
import { AIConfigError, AIQuotaExceededError, AIResponseError } from "../ai/errors.js";
import { LIVE_END_MARKER } from "../lib/liveInterview.js";

type RouterWithHandle = {
  handle: (req: unknown, res: unknown, next: (err?: unknown) => void) => void;
};

const USER_A = { id: 1, role: "user" };
const USER_B = { id: 2, role: "user" };

function fakeRes(done: (r: any) => void): any {
  const r: any = {
    statusCode: 200,
    body: null,
    headers: {} as Record<string, string>,
    chunks: [] as string[],
    writableEnded: false,
    status(c: number) {
      r.statusCode = c;
      return r;
    },
    json(o: any) {
      r.body = o;
      r.writableEnded = true;
      done(r);
      return r;
    },
    set(k: string, v: string) {
      r.headers[k] = v;
      return r;
    },
    setHeader(k: string, v: string) {
      r.headers[k] = v;
    },
    flushHeaders() {},
    write(s: string) {
      r.chunks.push(s);
      return true;
    },
    end() {
      r.writableEnded = true;
      done(r);
    },
  };
  return r;
}

function call(method: string, url: string, opts: { user?: any; body?: any } = {}): Promise<any> {
  return new Promise((resolve, reject) => {
    const r = fakeRes(resolve);
    (router as unknown as RouterWithHandle).handle(
      { method, url, params: {}, query: {}, body: opts.body, headers: {}, cookies: {}, ip: "127.0.0.1", __testUser: opts.user, on: () => {} },
      r,
      (err: any) => (err ? reject(err) : resolve(r))
    );
  });
}

function frames(r: any): Array<{ event: string; data: any }> {
  return r.chunks.join("").split("\n\n").filter(Boolean).map((block: string) => {
    const ev = /event: (.+)/.exec(block)?.[1] ?? "";
    const data = JSON.parse(/data: (.+)/.exec(block)?.[1] ?? "null");
    return { event: ev, data };
  });
}

const FIELDS = {
  name: "Muhammad Huzaifa",
  email: null,
  phone: null,
  skills: ["JavaScript", "React", "SQL"],
  education: ["BS Computer Science"],
  experienceYears: null,
};

beforeEach(() => {
  db.cvs = [
    { id: 10, userId: 1, status: "ready", parsedJson: FIELDS, userCorrectedJson: null },
    { id: 11, userId: 1, status: "failed", parsedJson: null, userCorrectedJson: null },
    { id: 20, userId: 2, status: "ready", parsedJson: FIELDS, userCorrectedJson: null },
  ];
  db.sessions = [];
  db.turns = [];
  db.nextSession = 1;
  db.nextTurn = 1;
  geminiOn = false;
  mockStream.mockReset();
  mockGap.mockReset();
  liveInterviewLimiter.reset();
});

async function newSession(): Promise<number> {
  const r = await call("POST", "/sessions", { user: USER_A, body: { cvId: 10 } });
  expect(r.statusCode).toBe(201);
  return r.body.sessionId;
}

describe("GET /status", () => {
  it("offers the live voice call only when Gemini is configured", async () => {
    expect((await call("GET", "/status", { user: USER_A })).body).toMatchObject({ provider: "template", live: false });
    geminiOn = true;
    expect((await call("GET", "/status", { user: USER_A })).body).toMatchObject({ provider: "gemini", live: true });
  });
});

describe("POST /sessions", () => {
  it("401 without login", async () => {
    expect((await call("POST", "/sessions", { body: { cvId: 10 } })).statusCode).toBe(401);
  });
  it("creates a session greeting the first name", async () => {
    const r = await call("POST", "/sessions", { user: USER_A, body: { cvId: 10 } });
    expect(r.statusCode).toBe(201);
    expect(r.body.candidateName).toBe("Huzaifa");
    expect(db.sessions[0].title.startsWith("Live interview")).toBe(true);
  });
  it("404 for someone else's CV, 409 for an unreadable CV, 400 bad id", async () => {
    expect((await call("POST", "/sessions", { user: USER_A, body: { cvId: 20 } })).statusCode).toBe(404);
    const r = await call("POST", "/sessions", { user: USER_A, body: { cvId: 11 } });
    expect(r.statusCode).toBe(409);
    expect(r.body.code).toBe("CV_NOT_READY");
    expect((await call("POST", "/sessions", { user: USER_A, body: { cvId: "x" } })).statusCode).toBe(400);
  });
});

describe("POST /sessions/:id/turn (SSE)", () => {
  it("template mode: meta → delta… → done, interviewer speaks first", async () => {
    const sid = await newSession();
    const r = await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10 } });
    expect(r.headers["Content-Type"]).toContain("text/event-stream");
    const f = frames(r);
    expect(f[0]).toEqual({ event: "meta", data: { provider: "template" } });
    expect(f.at(-1)?.event).toBe("done");
    const text = f.filter((x) => x.event === "delta").map((x) => x.data.text).join("");
    expect(text).toContain("Huzaifa");
    expect(db.turns).toHaveLength(1);
    expect(db.turns[0].role).toBe("assistant");
  });

  it("gemini mode streams deltas and strips the end marker", async () => {
    geminiOn = true;
    mockStream.mockImplementation(async (_p: string, _s: string, onDelta: (t: string) => void) => {
      onDelta("Thank you, Huzaifa. ");
      onDelta("Good luck![[END_");
      onDelta("INTERVIEW]]");
    });
    const sid = await newSession();
    await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10 } });
    const r = await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10, content: "please end the interview" } });
    const f = frames(r);
    const text = f.filter((x) => x.event === "delta").map((x) => x.data.text).join("");
    expect(text).toBe("Thank you, Huzaifa. Good luck!");
    expect(f.at(-1)).toMatchObject({ event: "done", data: { ended: true, language: "en" } });
    expect(db.turns.map((t) => t.role)).toEqual(["assistant", "user", "assistant"]);
    // Gemini gets the CV block in the system instruction and the
    // conversation as real chat turns (his words as plain user turns).
    const [contents, system] = mockStream.mock.calls[1] as unknown as [
      Array<{ role: string; parts: Array<{ text: string }> }>,
      string,
    ];
    expect(system).toContain("CANDIDATE CV");
    expect(system).toContain(LIVE_END_MARKER);
    expect(contents.at(-1)).toEqual({ role: "user", parts: [{ text: "please end the interview" }] });
  });

  it("rolls the candidate turn back when the AI fails", async () => {
    geminiOn = true;
    mockStream.mockResolvedValueOnce(undefined); // opening → empty reply → error
    const sid = await newSession();
    const first = frames(await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10 } }));
    expect(first.at(-1)?.event).toBe("error");
    expect(db.turns).toHaveLength(0);

    mockStream.mockImplementationOnce(async (_p: string, _s: string, d: (t: string) => void) => d("Hello Huzaifa. Tell me about yourself?"));
    await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10 } });
    mockStream.mockRejectedValueOnce(new Error("boom"));
    const r = await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10, content: "I am a student" } });
    const f = frames(r);
    expect(f.at(-1)).toMatchObject({ event: "error", data: { code: "AI_ERROR" } });
    expect(db.turns.map((t) => t.role)).toEqual(["assistant"]);
  });

  it("guards: other user's session 404, opening must be empty, answers must not be", async () => {
    const sid = await newSession();
    expect((await call("POST", `/sessions/${sid}/turn`, { user: USER_B, body: { cvId: 20 } })).statusCode).toBe(404);
    expect((await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10, content: "hi" } })).statusCode).toBe(400);
    await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10 } });
    expect((await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10 } })).statusCode).toBe(400);
  });

  it("a normal chat conversation is not a live session", async () => {
    db.sessions.push({ id: 99, userId: 1, title: "My chat" });
    expect((await call("POST", "/sessions/99/turn", { user: USER_A, body: { cvId: 10 } })).statusCode).toBe(404);
  });

  it("switches reply language after two Urdu answers", async () => {
    const sid = await newSession();
    await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10 } });
    await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10, content: "mera naam Huzaifa hai" } });
    const r = await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10, content: "mujhe coding bohat acha lagta hai" } });
    expect(frames(r).at(-1)?.data.language).toBe("roman-ur");
  });
});

describe("POST /sessions/:id/finish", () => {
  it("template: jobs + skill gap, Spoken English when much Urdu", async () => {
    const sid = await newSession();
    db.turns.push(
      { id: 1, conversationId: sid, role: "assistant", content: "Hi" },
      { id: 2, conversationId: sid, role: "user", content: "mera naam Huzaifa hai, mujhe React acha lagta hai" }
    );
    const r = await call("POST", `/sessions/${sid}/finish`, { user: USER_A, body: { cvId: 10 } });
    expect(r.statusCode).toBe(200);
    expect(r.body.provider).toBe("template");
    expect(r.body.jobs.length).toBeGreaterThan(0);
    expect(r.body.skillGap.some((s: any) => s.skill === "Spoken English")).toBe(true);
    expect(typeof r.body.disclaimer).toBe("string");
  });
  it("gemini JSON is used when valid, template when junk", async () => {
    geminiOn = true;
    const sid = await newSession();
    mockGap.mockResolvedValueOnce('{"targetRole":"Frontend Developer","requiredSkills":["React","Testing"],"shownInInterview":["Testing"]}');
    const r = await call("POST", `/sessions/${sid}/finish`, { user: USER_A, body: { cvId: 10 } });
    expect(r.body.provider).toBe("gemini");
    expect(r.body.targetRole).toBe("Frontend Developer");
    expect(r.body.skillGap).toEqual([
      { skill: "Testing", status: "shown-in-interview" },
      { skill: "React", status: "on-cv" },
    ]);
    mockGap.mockResolvedValueOnce("nope");
    const r2 = await call("POST", `/sessions/${sid}/finish`, { user: USER_A, body: { cvId: 10 } });
    expect(r2.body.provider).toBe("template");
  });
  it("gemini jobs + tips: AI jobs first, grounded skills, tip only on missing skills", async () => {
    geminiOn = true;
    const sid = await newSession();
    db.turns.push({ id: 1, conversationId: sid, role: "user", content: "I built a dashboard with React and Git" });
    mockGap.mockResolvedValueOnce(JSON.stringify({
      targetRole: "Frontend Developer",
      requiredSkills: ["React", "Docker", "Git"],
      shownInInterview: ["Git"],
      jobs: [{ title: "Junior React Developer", reason: "You built a dashboard with React.", haveSkills: ["React", "Vue"], learnSkills: ["Docker"] }],
      tips: { Docker: "Run your FYP API in a Docker container.", React: "ignored: already on CV" },
    }));
    const r = await call("POST", `/sessions/${sid}/finish`, { user: USER_A, body: { cvId: 10 } });
    expect(r.body.provider).toBe("gemini");
    expect(r.body.jobs[0]).toEqual({
      title: "Junior React Developer",
      reason: "You built a dashboard with React.",
      haveSkills: ["React"],
      learnSkills: ["Docker"],
    });
    expect(r.body.jobs.length).toBe(3);
    expect(r.body.skillGap).toEqual([
      { skill: "Docker", status: "missing", tip: "Run your FYP API in a Docker container." },
      { skill: "Git", status: "shown-in-interview" },
      { skill: "React", status: "on-cv" },
    ]);
  });
  it("zero answers: jobs still come from the CV skills", async () => {
    const sid = await newSession();
    db.turns.push({ id: 1, conversationId: sid, role: "assistant", content: "Hi Huzaifa" });
    const r = await call("POST", `/sessions/${sid}/finish`, { user: USER_A, body: { cvId: 10 } });
    expect(r.statusCode).toBe(200);
    expect(r.body.jobs.length).toBeGreaterThan(0);
    expect(r.body.skillGap.length).toBeGreaterThan(0);
  });
  it("404 for another user's session", async () => {
    const sid = await newSession();
    expect((await call("POST", `/sessions/${sid}/finish`, { user: USER_B, body: { cvId: 20 } })).statusCode).toBe(404);
  });
});

describe("classifySkills", () => {
  it("missing first, case-insensitive", () => {
    expect(classifySkills(["react", "Docker", "Git"], ["React"], ["git"])).toEqual([
      { skill: "Docker", status: "missing" },
      { skill: "Git", status: "shown-in-interview" },
      { skill: "react", status: "on-cv" },
    ]);
  });
});

describe("turn error reporting (laptop fix 2026-11-21)", () => {
  it("shows the safe config reason to the candidate", () => {
    const m = turnErrorMessage(new AIConfigError("Gemini rejected the API key. Check GEMINI_API_KEY (see README.md)."));
    expect(m).toContain("rejected the API key");
    expect(turnErrorMessage(new AIQuotaExceededError())).toContain("quota");
    expect(turnErrorMessage(new AIResponseError("Gemini timed out."))).toContain("Gemini timed out.");
    expect(turnErrorMessage(new Error("ER_NO_SUCH_TABLE secret detail"))).not.toContain("secret");
  });
  it("logs name + message, never the API key", () => {
    const prev = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "AIzaSyTESTKEY1234567890abcdefghij";
    try {
      const d = describeTurnError(new Error(`bad request key=AIzaSyTESTKEY1234567890abcdefghij`));
      expect(d.startsWith("Error: bad request")).toBe(true);
      expect(d).not.toContain("AIzaSyTESTKEY");
      expect(describeTurnError(new Error("x".repeat(500))).length).toBeLessThan(260);
    } finally {
      if (prev === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prev;
    }
  });
  it("the SSE error carries the config reason", async () => {
    geminiOn = true;
    mockStream.mockRejectedValueOnce(new AIConfigError("Gemini could not find the configured model. Check GEMINI_MODEL in .env (see README.md)."));
    const sid = await newSession();
    const f = frames(await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10 } }));
    expect(f.at(-1)).toMatchObject({ event: "error", data: { code: "AI_CONFIG" } });
    expect(f.at(-1)?.data.error).toContain("GEMINI_MODEL");
  });
});
