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
  results: [] as Record<string, any>[],
  nextSession: 1,
  nextTurn: 1,
  nextResult: 1,
  saveFails: false,
  finishedCheckFails: false,
};

vi.mock("../lib/liveInterviewStore.js", () => ({
  loadCandidateGoal: async () => "",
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
  // Same contract as the real store: only deletes a session with no turns.
  deleteEmptySession: async (id: number) => {
    if (db.turns.some((t) => t.conversationId === id)) return false;
    db.sessions = db.sessions.filter((s) => s.id !== id);
    return true;
  },
  deleteTurn: async (id: number) => {
    db.turns = db.turns.filter((t) => t.id !== id);
  },
  // Same contract as the real store: conversationId is UNIQUE (upsert).
  saveResult: async (input: { userId: number; conversationId: number; cvId: number | null; result: any }) => {
    if (db.saveFails) throw new Error("ER_NO_SUCH_TABLE: live_interview_results");
    const existing = db.results.find((r) => r.conversationId === input.conversationId);
    if (existing) {
      Object.assign(existing, { cvId: input.cvId, targetRole: input.result.targetRole, provider: input.result.provider, result: input.result });
      return existing.id;
    }
    const id = db.nextResult++;
    db.results.push({ id, ...input, targetRole: input.result.targetRole, provider: input.result.provider, createdAt: new Date(Date.UTC(2026, 10, 29, 0, id)) });
    return id;
  },
  listResults: async (userId: number, limit: number) =>
    db.results.filter((r) => r.userId === userId).sort((a, b) => b.id - a.id).slice(0, limit),
  findResult: async (id: number, userId: number) =>
    db.results.find((r) => r.id === id && r.userId === userId) ?? null,
  isSessionFinished: async (sid: number) => {
    if (db.finishedCheckFails) throw new Error("ER_NO_SUCH_TABLE: live_interview_results");
    return db.results.some((r) => r.conversationId === sid);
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
  INTERVIEW_FINISHED_MESSAGE,
  sessionFinished,
  FINISH_AI_PER_MODEL_MS,
  FINISH_AI_TOTAL_MS,
  RESULTS_LIST_LIMIT,
  cvInsightsLimiter,
  classifySkills,
  summarizeResult,
  transcriptSpeech,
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
  db.results = [];
  db.nextSession = 1;
  db.nextTurn = 1;
  db.nextResult = 1;
  db.saveFails = false;
  db.finishedCheckFails = false;
  geminiOn = false;
  mockStream.mockReset();
  mockGap.mockReset();
  liveInterviewLimiter.reset();
  cvInsightsLimiter.reset();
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
    // Fix 2026-11-29: a failed OPENING leaves no empty session behind.
    expect(first.at(-1)?.data.sessionClosed).toBe(true);
    expect(db.sessions.find((x) => x.id === sid)).toBeUndefined();

    const sid2 = await newSession();
    mockStream.mockImplementationOnce(async (_p: string, _s: string, d: (t: string) => void) => d("Hello Huzaifa. Tell me about yourself?"));
    await call("POST", `/sessions/${sid2}/turn`, { user: USER_A, body: { cvId: 10 } });
    mockStream.mockRejectedValueOnce(new Error("boom"));
    const r = await call("POST", `/sessions/${sid2}/turn`, { user: USER_A, body: { cvId: 10, content: "I am a student" } });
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
      matchPercent: 50,
    });
    expect(r.body.jobs.length).toBeGreaterThanOrEqual(3);
    expect(r.body.jobs.length).toBeLessThanOrEqual(8);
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

describe("saved results (fix P0-2)", () => {
  it("finish saves the result; a second finish updates the same row (no duplicate)", async () => {
    const sid = await newSession();
    db.turns.push(
      { id: 1, conversationId: sid, role: "assistant", content: "Hi" },
      { id: 2, conversationId: sid, role: "user", content: "um I built a React app, like, with SQL" }
    );
    const r1 = await call("POST", `/sessions/${sid}/finish`, { user: USER_A, body: { cvId: 10 } });
    expect(r1.statusCode).toBe(200);
    expect(r1.body.saved).toBe(true);
    expect(r1.body.resultId).toBe(1);
    expect(db.results).toHaveLength(1);
    expect(db.results[0]).toMatchObject({ userId: 1, conversationId: sid, cvId: 10 });
    expect(db.results[0].result.skillGap).toEqual(r1.body.skillGap);
    expect(r1.body.speech).toMatchObject({ answerCount: 1, wordCount: 9, fillerCount: 2, fillerPer100Words: 22.2 });
    const r2 = await call("POST", `/sessions/${sid}/finish`, { user: USER_A, body: { cvId: 10 } });
    expect(r2.body.resultId).toBe(1);
    expect(db.results).toHaveLength(1);
  });
  it("a save failure still returns the result, with saved=false", async () => {
    db.saveFails = true;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const sid = await newSession();
      const r = await call("POST", `/sessions/${sid}/finish`, { user: USER_A, body: { cvId: 10 } });
      expect(r.statusCode).toBe(200);
      expect(r.body.saved).toBe(false);
      expect(r.body.resultId).toBeNull();
      expect(r.body.jobs.length).toBeGreaterThan(0);
      expect(err).toHaveBeenCalled();
    } finally {
      err.mockRestore();
    }
  });
  it("another user's finish is refused and saves nothing", async () => {
    const sid = await newSession();
    const r = await call("POST", `/sessions/${sid}/finish`, { user: USER_B, body: { cvId: 20 } });
    expect(r.statusCode).toBe(404);
    expect(db.results).toHaveLength(0);
  });
  it("GET /results lists only the caller's results, newest first", async () => {
    const a1 = await newSession();
    await call("POST", `/sessions/${a1}/finish`, { user: USER_A, body: { cvId: 10 } });
    const a2 = await newSession();
    await call("POST", `/sessions/${a2}/finish`, { user: USER_A, body: { cvId: 10 } });
    db.results.push({ id: 99, userId: 2, conversationId: 50, cvId: 20, targetRole: "Other", provider: "template", result: { targetRole: "Other", jobs: [], skillGap: [], provider: "template", disclaimer: "" }, createdAt: new Date() });
    const r = await call("GET", "/results", { user: USER_A });
    expect(r.statusCode).toBe(200);
    expect(r.body.results.map((x: any) => x.sessionId)).toEqual([a2, a1]);
    expect(r.body.results.every((x: any) => x.id !== 99)).toBe(true);
    expect(typeof r.body.results[0].createdAt).toBe("string");
    expect(RESULTS_LIST_LIMIT).toBe(20);
  });
  it("GET /results/:id returns the full saved result to its owner only", async () => {
    const sid = await newSession();
    const f = await call("POST", `/sessions/${sid}/finish`, { user: USER_A, body: { cvId: 10 } });
    const own = await call("GET", `/results/${f.body.resultId}`, { user: USER_A });
    expect(own.statusCode).toBe(200);
    expect(own.body.result.skillGap).toEqual(f.body.skillGap);
    expect(own.body.result.saved).toBe(true);
    expect((await call("GET", `/results/${f.body.resultId}`, { user: USER_B })).statusCode).toBe(404);
    expect((await call("GET", "/results/abc", { user: USER_A })).statusCode).toBe(404);
    expect((await call("GET", "/results", {})).statusCode).toBe(401);
  });
  it("summarizeResult matches the end-screen numbers", () => {
    const s = summarizeResult({
      id: 3,
      userId: 1,
      conversationId: 7,
      cvId: null,
      targetRole: "Frontend Developer",
      provider: "gemini",
      result: {
        targetRole: "Frontend Developer",
        jobs: [{ title: "A", reason: "", haveSkills: [], learnSkills: [], matchPercent: 40 }, { title: "B", reason: "", haveSkills: [], learnSkills: [], matchPercent: 75 }],
        skillGap: [{ skill: "React", status: "on-cv" }, { skill: "Git", status: "shown-in-interview" }, { skill: "Docker", status: "missing" }, { skill: "CI", status: "missing" }],
        provider: "gemini",
        disclaimer: "",
        speech: { answerCount: 4, wordCount: 100, fillerCount: 3, fillerPer100Words: 3 },
      },
      createdAt: new Date(Date.UTC(2026, 10, 29)),
      updatedAt: new Date(Date.UTC(2026, 10, 29)),
    } as any);
    expect(s).toEqual({
      id: 3,
      sessionId: 7,
      targetRole: "Frontend Developer",
      provider: "gemini",
      readiness: 50,
      toLearn: 2,
      topMatch: 75,
      answerCount: 4,
      createdAt: "2026-11-29T00:00:00.000Z",
    });
  });
  it("a result stored as a JSON string (MariaDB LONGTEXT) is still read", async () => {
    const json = { targetRole: "QA Engineer", jobs: [], skillGap: [{ skill: "Testing", status: "missing" }], provider: "template", disclaimer: "d" };
    db.results.push({ id: 5, userId: 1, conversationId: 9, cvId: null, targetRole: "QA Engineer", provider: "template", result: JSON.stringify(json), createdAt: new Date() });
    const r = await call("GET", "/results/5", { user: USER_A });
    expect(r.statusCode).toBe(200);
    expect(r.body.result.skillGap).toEqual(json.skillGap);
    expect(r.body.summary.toLearn).toBe(1);
    db.results.push({ id: 6, userId: 1, conversationId: 10, cvId: null, targetRole: "X", provider: "template", result: "{bad", createdAt: new Date() });
    expect((await call("GET", "/results/6", { user: USER_A })).statusCode).toBe(404);
  });
  it("transcriptSpeech counts only the candidate's text", () => {
    expect(
      transcriptSpeech([
        { role: "interviewer", content: "um um um tell me" },
        { role: "candidate", content: "basically I did it" },
        { role: "candidate", content: "  " },
      ])
    ).toEqual({
      answerCount: 1,
      wordCount: 4,
      fillerCount: 1,
      fillerPer100Words: 25,
      avgWordsPerAnswer: 4,
      hedgingCount: 0,
      starFull: 0,
      starChecked: 0,
      // No browser-measured time → no pace (never guessed).
      wordsPerMinute: null,
    });
  });
});

describe("end screen timing (laptop fix 2026-11-29: 'signal timed out')", () => {
  it("finish gives Gemini a bounded per-model AND overall time, well under the browser's 60 s", async () => {
    geminiOn = true;
    mockGap.mockResolvedValueOnce("nope");
    const sid = await newSession();
    await call("POST", `/sessions/${sid}/finish`, { user: USER_A, body: { cvId: 10 } });
    expect(mockGap).toHaveBeenCalledTimes(1);
    expect(mockGap.mock.calls[0][1]).toEqual({ timeoutMs: FINISH_AI_PER_MODEL_MS, totalTimeoutMs: FINISH_AI_TOTAL_MS });
    expect(FINISH_AI_PER_MODEL_MS).toBeLessThanOrEqual(FINISH_AI_TOTAL_MS);
    expect(FINISH_AI_TOTAL_MS).toBeLessThanOrEqual(25_000);
  });
  it("a Gemini timeout still returns the template result (and saves it)", async () => {
    geminiOn = true;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mockGap.mockRejectedValueOnce(new AIResponseError("Gemini analysis timed out."));
      const sid = await newSession();
      const r = await call("POST", `/sessions/${sid}/finish`, { user: USER_A, body: { cvId: 10 } });
      expect(r.statusCode).toBe(200);
      expect(r.body.provider).toBe("template");
      expect(r.body.jobs.length).toBeGreaterThan(0);
      expect(r.body.source).toBe("interview");
      expect(r.body.saved).toBe(true);
    } finally {
      err.mockRestore();
    }
  });
  it("finish can be called again after a failure (Try again) — same saved row", async () => {
    const sid = await newSession();
    db.saveFails = true;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect((await call("POST", `/sessions/${sid}/finish`, { user: USER_A, body: { cvId: 10 } })).body.saved).toBe(false);
    } finally {
      err.mockRestore();
    }
    db.saveFails = false;
    const again = await call("POST", `/sessions/${sid}/finish`, { user: USER_A, body: { cvId: 10 } });
    expect(again.statusCode).toBe(200);
    expect(again.body.saved).toBe(true);
    expect(db.results).toHaveLength(1);
  });
});

describe("finished interview takes no more answers (QA fix 2026-11-29)", () => {
  it("after finish, /turn returns 409 INTERVIEW_FINISHED and stores nothing", async () => {
    const sid = await newSession();
    await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10 } });
    expect((await call("POST", `/sessions/${sid}/finish`, { user: USER_A, body: { cvId: 10 } })).body.saved).toBe(true);
    const before = db.turns.length;
    const r = await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10, answer: "one more answer" } });
    expect(r.statusCode).toBe(409);
    expect(r.body.code).toBe("INTERVIEW_FINISHED");
    expect(r.body.error).toBe(INTERVIEW_FINISHED_MESSAGE);
    expect(db.turns.length).toBe(before);
    expect(mockStream).not.toHaveBeenCalled();
  });
  it("finish can still be re-run on a finished session (Try again stays safe)", async () => {
    const sid = await newSession();
    await call("POST", `/sessions/${sid}/finish`, { user: USER_A, body: { cvId: 10 } });
    const again = await call("POST", `/sessions/${sid}/finish`, { user: USER_A, body: { cvId: 10 } });
    expect(again.statusCode).toBe(200);
    expect(db.results).toHaveLength(1);
  });
  it("an unsaved finish (save failed) does not lock the session; a new session is never blocked", async () => {
    const sid = await newSession();
    db.saveFails = true;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await call("POST", `/sessions/${sid}/finish`, { user: USER_A, body: { cvId: 10 } });
    } finally {
      err.mockRestore();
    }
    db.saveFails = false;
    const r = await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10 } });
    expect(r.statusCode).toBe(200);
    const other = await newSession();
    expect((await call("POST", `/sessions/${other}/turn`, { user: USER_A, body: { cvId: 10 } })).statusCode).toBe(200);
  });
  it("if the finished-check itself fails (migration not run) the interview is not blocked", async () => {
    const sid = await newSession();
    db.finishedCheckFails = true;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await sessionFinished(sid)).toBe(false);
      const r = await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10 } });
      expect(r.statusCode).toBe(200);
      expect(err).toHaveBeenCalled();
    } finally {
      err.mockRestore();
    }
  });
  it("another user's finished session is still 404, not 409", async () => {
    const sid = await newSession();
    await call("POST", `/sessions/${sid}/finish`, { user: USER_A, body: { cvId: 10 } });
    const r = await call("POST", `/sessions/${sid}/turn`, { user: USER_B, body: { cvId: 20 } });
    expect(r.statusCode).toBe(404);
  });
});

describe("POST /cv-insights (landing step 3, no interview)", () => {
  it("template: jobs + skill gap from the CV alone, not saved", async () => {
    const r = await call("POST", "/cv-insights", { user: USER_A, body: { cvId: 10 } });
    expect(r.statusCode).toBe(200);
    expect(r.body.source).toBe("cv");
    expect(r.body.saved).toBe(false);
    expect(r.body.resultId).toBeNull();
    expect(r.body.provider).toBe("template");
    expect(r.body.jobs.length).toBeGreaterThan(0);
    expect(r.body.skillGap.length).toBeGreaterThan(0);
    expect(r.body.skillGap.some((s: any) => s.status === "shown-in-interview")).toBe(false);
    expect(r.body.speech).toMatchObject({ answerCount: 0, wordCount: 0, fillerCount: 0, fillerPer100Words: 0 });
    expect(db.results).toHaveLength(0);
    expect(db.sessions).toHaveLength(0);
  });
  it("gemini: uses the AI analysis but never claims anything was shown in an interview", async () => {
    geminiOn = true;
    mockGap.mockResolvedValueOnce('{"targetRole":"Frontend Developer","requiredSkills":["React","Testing"],"shownInInterview":["Testing"]}');
    const r = await call("POST", "/cv-insights", { user: USER_A, body: { cvId: 10 } });
    expect(r.body.provider).toBe("gemini");
    expect(r.body.targetRole).toBe("Frontend Developer");
    expect(r.body.skillGap).toEqual([
      { skill: "Testing", status: "missing" },
      { skill: "React", status: "on-cv" },
    ]);
    expect(mockGap.mock.calls[0][1]).toEqual({ timeoutMs: FINISH_AI_PER_MODEL_MS, totalTimeoutMs: FINISH_AI_TOTAL_MS });
  });
  it("owner-only, ready CV only, valid id only, signed-in only", async () => {
    expect((await call("POST", "/cv-insights", { user: USER_A, body: { cvId: 20 } })).statusCode).toBe(404);
    expect((await call("POST", "/cv-insights", { user: USER_A, body: { cvId: 999 } })).statusCode).toBe(404);
    const notReady = await call("POST", "/cv-insights", { user: USER_A, body: { cvId: 11 } });
    expect(notReady.statusCode).toBe(409);
    expect(notReady.body.code).toBe("CV_NOT_READY");
    expect((await call("POST", "/cv-insights", { user: USER_A, body: { cvId: "10" } })).statusCode).toBe(400);
    expect((await call("POST", "/cv-insights", { body: { cvId: 10 } })).statusCode).toBe(401);
  });
  it("rate limited per user", async () => {
    for (let i = 0; i < 30; i++) {
      expect((await call("POST", "/cv-insights", { user: USER_A, body: { cvId: 10 } })).statusCode).toBe(200);
    }
    const r = await call("POST", "/cv-insights", { user: USER_A, body: { cvId: 10 } });
    expect(r.statusCode).toBe(429);
    expect(Number(r.headers["Retry-After"])).toBeGreaterThan(0);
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


// ---------------------------------------------------------------------------
// QA fixes 2026-11-29
// ---------------------------------------------------------------------------

describe("GET /sessions/:id (resume after refresh)", () => {
  it("owner gets the saved turns; others get 404; finished shows", async () => {
    const sid = await newSession();
    await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10 } });
    await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10, content: "I am a final year student" } });
    const r = await call("GET", `/sessions/${sid}`, { user: USER_A });
    expect(r.statusCode).toBe(200);
    expect(r.body).toMatchObject({ sessionId: sid, finished: false, full: false, coachMode: "coach" });
    expect(r.body.turns.map((t: any) => t.role)).toEqual(["interviewer", "candidate", "interviewer"]);
    expect((await call("GET", `/sessions/${sid}`, { user: USER_B })).statusCode).toBe(404);
    expect((await call("GET", `/sessions/${sid}`)).statusCode).toBe(401);
    expect((await call("GET", "/sessions/999", { user: USER_A })).statusCode).toBe(404);
    await call("POST", `/sessions/${sid}/finish`, { user: USER_A, body: { cvId: 10 } });
    expect((await call("GET", `/sessions/${sid}`, { user: USER_A })).body.finished).toBe(true);
  });
  it("resuming uses the SAME session (no new row)", async () => {
    const sid = await newSession();
    await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10 } });
    await call("GET", `/sessions/${sid}`, { user: USER_A });
    const r = await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10, content: "back after refresh" } });
    expect(frames(r).at(-1)?.event).toBe("done");
    expect(db.sessions).toHaveLength(1);
  });
});

describe("coach mode / real interview (start-screen choice)", () => {
  it("is stored with the session and survives resume; default is coach", async () => {
    const real = await call("POST", "/sessions", { user: USER_A, body: { cvId: 10, coachMode: "real" } });
    expect(real.body.coachMode).toBe("real");
    expect(db.sessions[0].title).toMatch(/\[real\]$/);
    expect((await call("GET", `/sessions/${real.body.sessionId}`, { user: USER_A })).body.coachMode).toBe("real");
    const plain = await call("POST", "/sessions", { user: USER_A, body: { cvId: 10 } });
    expect(plain.body.coachMode).toBe("coach");
    const junk = await call("POST", "/sessions", { user: USER_A, body: { cvId: 10, coachMode: "<script>" } });
    expect(junk.body.coachMode).toBe("coach");
  });
  it("the chosen mode reaches Sara's text instruction", async () => {
    geminiOn = true;
    mockStream.mockImplementation(async (_p: string, _s: string, d: (t: string) => void) => d("Hello Huzaifa."));
    const r = await call("POST", "/sessions", { user: USER_A, body: { cvId: 10, coachMode: "real" } });
    await call("POST", `/sessions/${r.body.sessionId}/turn`, { user: USER_A, body: { cvId: 10 } });
    expect(String(mockStream.mock.calls[0][1])).toContain("This session is in REAL mode");
    const c = await newSession();
    await call("POST", `/sessions/${c}/turn`, { user: USER_A, body: { cvId: 10 } });
    expect(String(mockStream.mock.calls[1][1])).toContain("This session is in COACH mode");
  });
});

describe("Hindi-script guard on Sara's replies", () => {
  it("replaces a Devanagari reply and saves the safe line instead", async () => {
    geminiOn = true;
    mockStream.mockImplementationOnce(async (_p: string, _s: string, d: (t: string) => void) => d("Hello Huzaifa. Tell me about yourself?"));
    const sid = await newSession();
    await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10 } });
    mockStream.mockImplementationOnce(async (_p: string, _s: string, d: (t: string) => void) => {
      d("Theek hai, ");
      d("आपका प्रोजेक्ट अच्छा है");
    });
    const r = await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10, content: "mera project ek job portal tha" } });
    const f = frames(r);
    const shown = f.filter((x) => x.event === "delta").map((x) => x.data.text).join("");
    expect(shown).not.toMatch(/[\u0900-\u097F]/);
    const rep = f.find((x) => x.event === "replace");
    expect(rep).toBeTruthy();
    expect(rep!.data.text).not.toMatch(/[\u0900-\u097F]/);
    const saved = db.turns.filter((t) => t.role === "assistant").at(-1)!.content;
    expect(saved).toBe(rep!.data.text);
    expect(saved).not.toMatch(/[\u0900-\u097F]/);
    // Same words, now in Urdu letters (not a canned line).
    expect(saved).toContain("آپکا پروجیکٹ اچھا ہے");
  });
  it("his own Hindi-letter words are saved in Urdu letters", async () => {
    const sid = await newSession();
    await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10 } });
    await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10, content: "मैं ने कंप्यूटर साइंस पढ़ी है" } });
    const mine = db.turns.filter((t) => t.role === "user").at(-1)!.content;
    expect(mine).toBe("میں نے کمپیوٹر سائنس پڑھی ہے");
  });
});

describe("finish: per-answer feedback + speaking numbers", () => {
  it("template feedback per answer, wpm only from measured time", async () => {
    const sid = await newSession();
    await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10 } });
    await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10, content: "I built a job portal project in React and SQL with my team, um, basically for our final year." } });
    const r = await call("POST", `/sessions/${sid}/finish`, { user: USER_A, body: { cvId: 10, timing: { spokenWords: 120, spokenSeconds: 60 } } });
    expect(r.statusCode).toBe(200);
    expect(r.body.answerFeedback).toHaveLength(1);
    expect(r.body.answerFeedback[0]).toMatchObject({ n: 1, source: "template" });
    expect(r.body.answerFeedback[0].improve.length).toBeGreaterThan(0);
    expect(r.body.speech.wordsPerMinute).toBe(120);
    const r2 = await call("POST", `/sessions/${sid}/finish`, { user: USER_A, body: { cvId: 10 } });
    expect(r2.body.speech.wordsPerMinute).toBeNull();
  });
  it("Gemini wording is merged from the SAME skill-gap call", async () => {
    geminiOn = true;
    mockStream.mockImplementation(async (_p: string, _s: string, d: (t: string) => void) => d("Tell me about a project."));
    const sid = await newSession();
    await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10 } });
    await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10, content: "I built a job portal in React for students" } });
    mockGap.mockResolvedValueOnce(
      JSON.stringify({
        targetRole: "Frontend Developer",
        requiredSkills: ["React"],
        shownInInterview: ["React"],
        feedback: [{ n: 1, good: "Clear project.", improve: "Add the result.", betterLine: "I built a React job portal used by 50 students." }],
      })
    );
    const r = await call("POST", `/sessions/${sid}/finish`, { user: USER_A, body: { cvId: 10 } });
    expect(mockGap).toHaveBeenCalledTimes(1);
    expect(String(mockGap.mock.calls[0][0])).toContain("NUMBERED ANSWERS");
    expect(r.body.answerFeedback[0]).toMatchObject({ source: "gemini", improve: "Add the result." });
  });
});

describe("three modes: teach stored; real mode adds the English check", () => {
  it("teach mode is stored and reaches the instruction", async () => {
    geminiOn = true;
    mockStream.mockImplementation(async (_p: string, _s: string, d: (t: string) => void) => d("Hello Huzaifa."));
    const r = await call("POST", "/sessions", { user: USER_A, body: { cvId: 10, coachMode: "teach" } });
    expect(r.body.coachMode).toBe("teach");
    expect((await call("GET", `/sessions/${r.body.sessionId}`, { user: USER_A })).body.coachMode).toBe("teach");
    await call("POST", `/sessions/${r.body.sessionId}/turn`, { user: USER_A, body: { cvId: 10 } });
    expect(String(mockStream.mock.calls[0][1])).toContain("This session is in ENGLISH SPOKEN AND COMMUNICATION mode");
  });
  it("real mode: template English check quotes only his words; coach mode has none", async () => {
    const real = (await call("POST", "/sessions", { user: USER_A, body: { cvId: 10, coachMode: "real" } })).body.sessionId;
    await call("POST", `/sessions/${real}/turn`, { user: USER_A, body: { cvId: 10 } });
    const said = "Last year I have did a project in React. It was a online shop.";
    await call("POST", `/sessions/${real}/turn`, { user: USER_A, body: { cvId: 10, content: said } });
    const r = await call("POST", `/sessions/${real}/finish`, { user: USER_A, body: { cvId: 10 } });
    const ec = r.body.englishCheck;
    expect(ec).toMatchObject({ source: "template", checkedAnswers: 1, skippedUrdu: 0 });
    expect(ec.items.length).toBeGreaterThanOrEqual(2);
    for (const it of ec.items) {
      expect(said).toContain(it.said);
      expect(it.better).not.toBe(it.said);
      expect(it.why.length).toBeGreaterThan(0);
    }
    const coach = await newSession();
    await call("POST", `/sessions/${coach}/turn`, { user: USER_A, body: { cvId: 10 } });
    await call("POST", `/sessions/${coach}/turn`, { user: USER_A, body: { cvId: 10, content: said } });
    expect((await call("POST", `/sessions/${coach}/finish`, { user: USER_A, body: { cvId: 10 } })).body.englishCheck).toBeUndefined();
  });
  it("real mode + Gemini: invented mistakes are dropped, real ones kept", async () => {
    geminiOn = true;
    mockStream.mockImplementation(async (_p: string, _s: string, d: (t: string) => void) => d("Tell me about a project."));
    const sid = (await call("POST", "/sessions", { user: USER_A, body: { cvId: 10, coachMode: "real" } })).body.sessionId;
    await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10 } });
    await call("POST", `/sessions/${sid}/turn`, { user: USER_A, body: { cvId: 10, content: "I am work on React since two year." } });
    mockGap.mockResolvedValueOnce(
      JSON.stringify({
        targetRole: "Frontend Developer",
        requiredSkills: ["React"],
        shownInInterview: ["React"],
        englishCheck: [
          { kind: "tense", said: "I am work on React since two year", better: "I have worked with React for two years", why: "Use 'have worked' for time up to now." },
          { kind: "word", said: "I goed to the office", better: "I went to the office", why: "invented" },
        ],
      })
    );
    const r = await call("POST", `/sessions/${sid}/finish`, { user: USER_A, body: { cvId: 10 } });
    expect(String(mockGap.mock.calls[0][0])).toContain("englishCheck: real English mistakes");
    expect(r.body.englishCheck.source).toBe("gemini");
    expect(r.body.englishCheck.items.map((x: any) => x.said)).toEqual(["I am work on React since two year"]);
  });
});
