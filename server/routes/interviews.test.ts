/**
 * Tests for the interview runner routes (server/routes/interviews.ts) —
 * Task 05 batch RUNNER: M-B2 (transactional create), L-16 (zero-question
 * start), L-4 (guarded transitionTo), H-8 (answer error path → 503).
 *
 * The DB, auth middleware, and AI clients are faked:
 * - drizzle/db.js → in-memory store (no MySQL, no env vars needed).
 *   The fake EVALUATES where() conditions (eq / gt / lt / inArray /
 *   and) against the stored rows — unlike the chat test fake, whose
 *   where() is a no-op — so the L-4 affected-rows guard and the
 *   transaction rollback below are genuinely exercised, not assumed.
 * - requireAuth → test double reading req.__testUser (401 when absent).
 * - ai/index.js + ai/config.js + ai/chatProvider.js → vi.fn()s.
 *
 * What IS real: the router, transitionTo, the state machine, validation,
 * rate limiting, and the status mapping (409 / 503 / 500).
 *
 * Test limitations (documented): the fake is MySQL-shaped, not MySQL —
 * a real rollback against MySQL still needs a live database (BLOCKED
 * here). The fake's transaction() snapshots the store and discards it
 * on throw, which is the same observable contract: a failed questions
 * insert leaves no orphan session row.
 *
 * Run: pnpm test
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";

// ---------------------------------------------------------------------------
// Fake drizzle client
// ---------------------------------------------------------------------------

function tableName(t: unknown): string {
  try {
    return getTableName(t as any);
  } catch {
    return "unknown";
  }
}

/** Flatten a drizzle SQL condition into ordered tokens. */
function conditionTokens(cond: unknown): (string | { col: string } | { param: unknown })[] {
  const tokens: (string | { col: string } | { param: unknown })[] = [];
  const walk = (node: unknown): void => {
    if (node === null || typeof node !== "object") return;
    const n = node as Record<string, unknown>;
    if (Array.isArray(n.value)) {
      tokens.push((n.value as unknown[]).join(""));
      return;
    }
    if (Array.isArray(n.queryChunks)) {
      for (const ch of n.queryChunks as unknown[]) walk(ch);
      return;
    }
    if (typeof n.name === "string" && "dataType" in n) {
      tokens.push({ col: n.name as string });
      return;
    }
    if ("value" in n) tokens.push({ param: n.value });
  };
  walk(cond);
  return tokens;
}

interface Clause {
  col: string;
  op: "=" | ">" | "<" | "in";
  value: unknown;
}

/** Extract `col = ?` / `col > ?` / `col < ?` / `col in (?, …)` clauses. */
function clausesOf(cond: unknown): Clause[] {
  const tokens = conditionTokens(cond);
  const clauses: Clause[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (typeof t !== "object" || !("col" in t)) continue;
    const opToken = tokens[i + 1];
    if (typeof opToken !== "string") continue;
    const opStr = opToken.trim();
    const next = tokens[i + 2];
    if (opStr === "=" && next && typeof next === "object" && "param" in next) {
      clauses.push({ col: t.col, op: "=", value: next.param });
    } else if (opStr === ">" && next && typeof next === "object" && "param" in next) {
      clauses.push({ col: t.col, op: ">", value: next.param });
    } else if (opStr === "<" && next && typeof next === "object" && "param" in next) {
      clauses.push({ col: t.col, op: "<", value: next.param });
    } else if (opStr.toLowerCase().includes("in")) {
      const values: unknown[] = [];
      let j = i + 2;
      while (
        j < tokens.length &&
        typeof tokens[j] === "object" &&
        tokens[j] !== null &&
        "param" in (tokens[j] as object)
      ) {
        values.push((tokens[j] as { param: unknown }).param);
        j++;
      }
      if (values.length > 0) clauses.push({ col: t.col, op: "in", value: values });
    }
  }
  return clauses;
}

function rowMatches(row: Record<string, any>, cond: unknown): boolean {
  if (cond === undefined) return true;
  return clausesOf(cond).every((c) => {
    const actual = row[c.col];
    if (c.op === "=") return actual === c.value;
    if (c.op === "in") return (c.value as unknown[]).includes(actual);
    if (c.op === ">") return actual > (c.value as number);
    if (c.op === "<") {
      const a = actual instanceof Date ? actual.getTime() : actual;
      const b =
        c.value instanceof Date ? c.value.getTime() : (c.value as number);
      return a < b;
    }
    return false;
  });
}

type Store = {
  sessions: Record<string, any>[];
  questions: Record<string, any>[];
  answers: Record<string, any>[];
  evaluations: Record<string, any>[];
  users: Record<string, any>[];
  jobProfiles: Record<string, any>[];
  cvs: Record<string, any>[];
  nextSessionId: number;
  nextQuestionId: number;
  nextAnswerId: number;
  nextEvalId: number;
  failQuestionsInsert: boolean;
};

function freshStore(): Store {
  return {
    sessions: [],
    questions: [],
    answers: [],
    evaluations: [],
    users: [{ id: 1, name: "Test User" }],
    jobProfiles: [],
    cvs: [],
    nextSessionId: 1,
    nextQuestionId: 1,
    nextAnswerId: 1,
    nextEvalId: 1,
    failQuestionsInsert: false,
  };
}

function rowsFor(store: Store, table: unknown): Record<string, any>[] {
  switch (tableName(table)) {
    case "interview_sessions":
      return store.sessions;
    case "interview_questions":
      return store.questions;
    case "interview_answers":
      return store.answers;
    case "answer_evaluations":
      return store.evaluations;
    case "users":
      return store.users;
    case "job_profiles":
      return store.jobProfiles;
    case "cvs":
      return store.cvs;
    default:
      return [];
  }
}

function nextIdFor(store: Store, table: unknown): number {
  switch (tableName(table)) {
    case "interview_sessions":
      return store.nextSessionId++;
    case "interview_questions":
      return store.nextQuestionId++;
    case "interview_answers":
      return store.nextAnswerId++;
    case "answer_evaluations":
      return store.nextEvalId++;
    default:
      return 0;
  }
}

function makeChain(rows: Record<string, any>[]) {
  const c: any = {
    _rows: [...rows],
    where(cond: unknown) {
      c._rows = c._rows.filter((r: Record<string, any>) => rowMatches(r, cond));
      return c;
    },
    orderBy() {
      // Every orderBy in the tested paths is ascending (orderIndex / id).
      c._rows = [...c._rows].sort(
        (a: any, b: any) => (a.orderIndex ?? a.id) - (b.orderIndex ?? b.id)
      );
      return c;
    },
    limit(n: number) {
      c._rows = c._rows.slice(0, n);
      return c;
    },
    then(res: (v: unknown) => void) {
      return Promise.resolve(c._rows).then(res);
    },
  };
  return c;
}

function makeInsert(store: Store, table: unknown) {
  return {
    values: (v: Record<string, any> | Record<string, any>[]) => {
      const vals = Array.isArray(v) ? v : [v];
      let done = false;
      let inserted: Record<string, any>[] = [];
      const perform = () => {
        if (done) return inserted;
        done = true;
        const name = tableName(table);
        if (name === "interview_questions" && store.failQuestionsInsert) {
          throw new Error("questions insert failed (test fault)");
        }
        if (name === "interview_answers") {
          for (const row of vals) {
            if (store.answers.some((a) => a.questionId === row.questionId)) {
              throw new Error(
                `Duplicate entry '${row.questionId}' for key 'interview_answers.questionId'`
              );
            }
          }
        }
        inserted = vals.map((row) => {
          const id = nextIdFor(store, table);
          const full = {
            id,
            ...row,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          rowsFor(store, table).push(full);
          return full;
        });
        return inserted;
      };
      const chain: any = {
        $returningId: () => Promise.resolve(perform()).then((rows) => rows.map((r) => ({ id: r.id }))),
        then(res: (v: unknown) => void) {
          return Promise.resolve(perform()).then(() => res([]));
        },
      };
      return chain;
    },
  };
}

function makeClient(store: Store) {
  const client: any = {
    select: () => ({
      from: (table: unknown) => makeChain(rowsFor(store, table)),
    }),
    insert: (table: unknown) => makeInsert(store, table),
    update: (table: unknown) => ({
      set: (patch: Record<string, any>) => ({
        where(cond: unknown) {
          const targets = rowsFor(store, table).filter((r) =>
            rowMatches(r, cond)
          );
          for (const r of targets) Object.assign(r, patch);
          return Promise.resolve([{ affectedRows: targets.length }]);
        },
      }),
    }),
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      // Snapshot the store; discard it when fn throws (rollback).
      const snap: Store = {
        sessions: store.sessions.map((r) => ({ ...r })),
        questions: store.questions.map((r) => ({ ...r })),
        answers: store.answers.map((r) => ({ ...r })),
        evaluations: store.evaluations.map((r) => ({ ...r })),
        users: store.users.map((r) => ({ ...r })),
        jobProfiles: store.jobProfiles.map((r) => ({ ...r })),
        cvs: store.cvs.map((r) => ({ ...r })),
        nextSessionId: store.nextSessionId,
        nextQuestionId: store.nextQuestionId,
        nextAnswerId: store.nextAnswerId,
        nextEvalId: store.nextEvalId,
        failQuestionsInsert: store.failQuestionsInsert,
      };
      const tx = makeClient(snap);
      const out = await fn(tx);
      store.sessions = snap.sessions;
      store.questions = snap.questions;
      store.answers = snap.answers;
      store.evaluations = snap.evaluations;
      store.users = snap.users;
      store.jobProfiles = snap.jobProfiles;
      store.cvs = snap.cvs;
      store.nextSessionId = snap.nextSessionId;
      store.nextQuestionId = snap.nextQuestionId;
      store.nextAnswerId = snap.nextAnswerId;
      store.nextEvalId = snap.nextEvalId;
      return out;
    },
  };
  return client;
}

vi.mock("../../drizzle/db.js", () => {
  const store = freshStore();
  return { db: makeClient(store), __interviewTestStore: store };
});

vi.mock("../middleware/requireAuth.js", () => ({
  requireAuth: (req: any, res: any, next: any) => {
    const u = req.__testUser;
    if (!u) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    req.user = u;
    next();
  },
}));

const mockSafeGenerateQuestions = vi.fn();
const mockProcessTurnEvaluation = vi.fn();
vi.mock("../ai/index.js", () => ({
  safeGenerateQuestions: (...args: any[]) => mockSafeGenerateQuestions(...args),
  processTurnEvaluation: (...args: any[]) => mockProcessTurnEvaluation(...args),
  buildCvSkillsMatrix: () => "",
  buildSessionMetrics: () => "",
  toTruncatedHistory: () => [],
}));
vi.mock("../ai/config.js", () => ({
  activeProviderName: () => "template",
}));
vi.mock("../ai/chatProvider.js", () => ({
  chatReply: vi.fn(),
}));

import router, { transitionTo } from "./interviews.js";
import {
  interviewAnswerLimiter,
  interviewCreateLimiter,
} from "../lib/rateLimit.js";
import { StateError, StaleStateError } from "../lib/interviewState.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function store(): Promise<Store> {
  const mod = (await import("../../drizzle/db.js")) as any;
  return mod.__interviewTestStore as Store;
}

function req(
  method: string,
  url: string,
  opts: { user?: any; body?: any; query?: any } = {}
): any {
  return {
    method,
    url,
    params: {},
    query: opts.query ?? {},
    body: opts.body,
    cookies: {},
    headers: {},
    ip: "127.0.0.1",
    __testUser: opts.user,
  };
}

function res(): any {
  const r: any = {
    statusCode: 200,
    body: null as any,
    headers: {} as Record<string, string>,
    status(c: number) {
      r.statusCode = c;
      return r;
    },
    json(o: any) {
      r.body = o;
      return r;
    },
    set(k: string, v: string) {
      r.headers[k] = v;
      return r;
    },
  };
  return r;
}

type RouterWithHandle = {
  handle: (req: unknown, res: unknown, next: (err?: unknown) => void) => void;
};

function call(method: string, url: string, opts: any = {}): Promise<any> {
  return new Promise((resolve, reject) => {
    const r = res();
    const originalJson = r.json.bind(r);
    r.json = (o: any) => {
      originalJson(o);
      resolve(r);
      return r;
    };
    (router as unknown as RouterWithHandle).handle(
      req(method, url, opts),
      r,
      (err: any) => (err ? reject(err) : resolve(r))
    );
  });
}

const USER = { id: 1, role: "user" };

function seedSession(
  s: Store,
  patch: Record<string, any> = {}
): Record<string, any> {
  const row = {
    id: s.nextSessionId++,
    userId: 1,
    jobProfileId: null,
    cvId: null,
    interviewLanguage: "en",
    responseLanguage: "en",
    feedbackLanguage: "en",
    evaluationLanguage: "en",
    status: "created",
    currentQuestionIndex: 0,
    totalQuestions: 1,
    questionProvider: "template",
    startedAt: null,
    completedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...patch,
  };
  s.sessions.push(row);
  return row;
}

function seedQuestion(
  s: Store,
  sessionId: number,
  orderIndex = 0
): Record<string, any> {
  const row = {
    id: s.nextQuestionId++,
    sessionId,
    orderIndex,
    category: "technical",
    questionText: `Question ${orderIndex + 1}?`,
    rubricHints: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  s.questions.push(row);
  return row;
}

const GOOD_OUTCOME = {
  data: {
    shouldCompleteSession: false,
    adaptiveFollowUpQuestion: "",
  },
  evaluation: {
    scores: { relevance: 4, depth: 4, clarity: 4, structure: 4 },
    overallScore: 4,
    feedbackText: "Good answer.",
    strengths: ["clear"],
    improvements: ["more detail"],
  },
  isAiGenerated: false,
  usedFallback: false,
  fallbackReason: null,
};

beforeEach(async () => {
  const s = await store();
  s.sessions.length = 0;
  s.questions.length = 0;
  s.answers.length = 0;
  s.evaluations.length = 0;
  s.jobProfiles.length = 0;
  s.cvs.length = 0;
  s.nextSessionId = 1;
  s.nextQuestionId = 1;
  s.nextAnswerId = 1;
  s.nextEvalId = 1;
  s.failQuestionsInsert = false;
  interviewCreateLimiter.reset();
  interviewAnswerLimiter.reset();
  mockSafeGenerateQuestions.mockReset();
  mockProcessTurnEvaluation.mockReset();
  mockProcessTurnEvaluation.mockResolvedValue(GOOD_OUTCOME);
});

// ---------------------------------------------------------------------------
// M-B2 — transactional create
// ---------------------------------------------------------------------------

describe("M-B2: POST / creates session + questions in one transaction", () => {
  it("creates the session and its questions and returns the new id", async () => {
    mockSafeGenerateQuestions.mockResolvedValue({
      result: [
        { category: "technical", text: "Q1?", rubricHints: [] },
        { category: "behavioral", text: "Q2?", rubricHints: [] },
      ],
      provider: "template",
      usedFallback: false,
      fallbackReason: null,
    });
    const r = await call("POST", "/", {
      user: USER,
      body: { questionCount: 3 },
    });
    expect(r.statusCode).toBe(201);
    expect(r.body.session.id).toBe(1);
    expect(r.body.session.totalQuestions).toBe(2);
    expect(r.body.questions).toHaveLength(2);
    const s = await store();
    expect(s.sessions).toHaveLength(1);
    expect(s.questions).toHaveLength(2);
    expect(s.questions.every((q) => q.sessionId === 1)).toBe(true);
  });

  it("rolls back the session when the questions insert fails (no orphan)", async () => {
    mockSafeGenerateQuestions.mockResolvedValue({
      result: [{ category: "technical", text: "Q1?", rubricHints: [] }],
      provider: "template",
      usedFallback: false,
      fallbackReason: null,
    });
    const s = await store();
    s.failQuestionsInsert = true;
    const r = await call("POST", "/", {
      user: USER,
      body: { questionCount: 3 },
    });
    // The transaction throws; asyncHandler maps it to a generic 500.
    expect(r.statusCode).toBe(500);
    expect(s.sessions).toHaveLength(0);
    expect(s.questions).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// M-B21 — create passes job description + CV profile to question generation
// ---------------------------------------------------------------------------

describe("M-B21: POST / personalizes template questions from profile + CV", () => {
  const GENERATED = {
    result: [{ category: "technical", text: "Q1?", rubricHints: [] }],
    provider: "template",
    usedFallback: false,
    fallbackReason: null,
  };

  async function seedProfileAndCv(s: Store) {
    s.jobProfiles.push({
      id: 1,
      userId: 1,
      title: "Frontend Developer",
      company: "Acme",
      description:
        "Build and deploy React apps, mentor juniors, talk to clients.",
      requiredSkills: ["react", "javascript"],
    });
    s.cvs.push({
      id: 1,
      userId: 1,
      originalFilename: "cv.pdf",
      storedPath: "/uploads/cv.pdf",
      mimeType: "application/pdf",
      fileSize: 100,
      status: "ready",
      parsedJson: {
        name: "Test",
        email: null,
        phone: null,
        skills: ["javascript", "react"],
        education: ["BS Computer Science"],
        experienceYears: 5,
        confidence: "medium",
      },
      userCorrectedJson: null,
    });
  }

  it("passes the job description and the CV profile into safeGenerateQuestions", async () => {
    mockSafeGenerateQuestions.mockResolvedValue(GENERATED);
    const s = await store();
    await seedProfileAndCv(s);
    const r = await call("POST", "/", {
      user: USER,
      body: { questionCount: 3, jobProfileId: 1, cvId: 1 },
    });
    expect(r.statusCode).toBe(201);
    expect(mockSafeGenerateQuestions).toHaveBeenCalledTimes(1);
    const input = mockSafeGenerateQuestions.mock.calls[0][0];
    expect(input.jobTitle).toBe("Frontend Developer");
    expect(input.requiredSkills).toEqual(["react", "javascript"]);
    expect(input.cvSkills).toEqual(["javascript", "react"]);
    expect(input.jobDescription).toBe(
      "Build and deploy React apps, mentor juniors, talk to clients."
    );
    expect(input.cvProfile).toEqual({
      education: ["BS Computer Science"],
      experienceYears: 5,
    });
  });

  it("prefers userCorrectedJson over parsedJson for the CV profile", async () => {
    mockSafeGenerateQuestions.mockResolvedValue(GENERATED);
    const s = await store();
    await seedProfileAndCv(s);
    s.cvs[0].userCorrectedJson = {
      name: "Test",
      email: null,
      phone: null,
      skills: ["javascript", "react", "typescript"],
      education: ["MS Software Engineering"],
      experienceYears: 1,
    };
    const r = await call("POST", "/", {
      user: USER,
      body: { questionCount: 3, jobProfileId: 1, cvId: 1 },
    });
    expect(r.statusCode).toBe(201);
    const input = mockSafeGenerateQuestions.mock.calls[0][0];
    expect(input.cvSkills).toEqual(["javascript", "react", "typescript"]);
    expect(input.cvProfile).toEqual({
      education: ["MS Software Engineering"],
      experienceYears: 1,
    });
  });

  it("passes neither field when there is no job profile and no CV", async () => {
    mockSafeGenerateQuestions.mockResolvedValue(GENERATED);
    const r = await call("POST", "/", {
      user: USER,
      body: { questionCount: 3 },
    });
    expect(r.statusCode).toBe(201);
    const input = mockSafeGenerateQuestions.mock.calls[0][0];
    expect(input.jobDescription).toBeUndefined();
    expect(input.cvProfile).toBeUndefined();
  });

  it("passes no cvProfile when the CV carries no education or experience", async () => {
    mockSafeGenerateQuestions.mockResolvedValue(GENERATED);
    const s = await store();
    await seedProfileAndCv(s);
    s.cvs[0].parsedJson = {
      name: "Test",
      email: null,
      phone: null,
      skills: ["javascript"],
      education: [],
      experienceYears: null,
      confidence: "low",
    };
    const r = await call("POST", "/", {
      user: USER,
      body: { questionCount: 3, jobProfileId: 1, cvId: 1 },
    });
    expect(r.statusCode).toBe(201);
    const input = mockSafeGenerateQuestions.mock.calls[0][0];
    // The description still personalizes; the empty profile does not.
    expect(input.jobDescription).toBe(
      "Build and deploy React apps, mentor juniors, talk to clients."
    );
    expect(input.cvProfile).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// L-16 — zero-question start
// ---------------------------------------------------------------------------

describe("L-16: POST /:id/start with zero questions", () => {
  it("returns 409 with a clear message and leaves the session created", async () => {
    const s = await store();
    const session = seedSession(s);
    const r = await call("POST", `/${session.id}/start`, { user: USER });
    expect(r.statusCode).toBe(409);
    expect(r.body.error).toMatch(/no questions/i);
    expect(s.sessions[0].status).toBe("created");
  });

  it("starts normally when questions exist", async () => {
    const s = await store();
    const session = seedSession(s);
    seedQuestion(s, session.id);
    const r = await call("POST", `/${session.id}/start`, { user: USER });
    expect(r.statusCode).toBe(200);
    expect(r.body.session.status).toBe("awaiting_answer");
    expect(r.body.question.questionText).toBe("Question 1?");
  });
});

// ---------------------------------------------------------------------------
// L-4 — guarded transitionTo
// ---------------------------------------------------------------------------

describe("L-4: transitionTo guards on the DB row, not stale memory", () => {
  it("throws StaleStateError when the row moved underneath the caller", async () => {
    const s = await store();
    const row = seedSession(s, { status: "paused" });
    // In-memory view still says `created` (legal created → asking), but
    // the DB row is already `paused`: the guarded UPDATE matches 0 rows.
    const staleView = { ...row, status: "created" };
    await expect(transitionTo(staleView as any, "asking")).rejects.toThrow(
      StaleStateError
    );
    await expect(transitionTo(staleView as any, "asking")).rejects.toThrow(
      /changed state/
    );
    expect(s.sessions[0].status).toBe("paused");
  });

  it("succeeds when the in-memory status matches the DB row", async () => {
    const s = await store();
    const row = seedSession(s, { status: "created" });
    const updated = await transitionTo(row as any, "asking");
    expect(updated.status).toBe("asking");
    expect(s.sessions[0].status).toBe("asking");
  });

  it("StaleStateError is a StateError, so routes map it to 409", () => {
    expect(new StaleStateError("created", "asking")).toBeInstanceOf(StateError);
  });
});

// ---------------------------------------------------------------------------
// H-8 — answer error path
// ---------------------------------------------------------------------------

describe("H-8: POST /:id/answer evaluation failure", () => {
  it("returns 503 (not 500), marks the session failed, and keeps the answer", async () => {
    mockProcessTurnEvaluation.mockRejectedValue(new Error("boom"));
    const s = await store();
    const session = seedSession(s, { status: "awaiting_answer" });
    const q = seedQuestion(s, session.id);
    const r = await call("POST", `/${session.id}/answer`, {
      user: USER,
      body: { answerText: "My answer." },
    });
    expect(r.statusCode).toBe(503);
    expect(r.body.error).toMatch(/Evaluation failed/);
    expect(s.sessions[0].status).toBe("failed");
    expect(s.answers).toHaveLength(1);
    expect(s.answers[0].questionId).toBe(q.id);
  });

  it("duplicate submit returns 409 and hands the turn back to awaiting_answer", async () => {
    const s = await store();
    const session = seedSession(s, { status: "awaiting_answer" });
    const q = seedQuestion(s, session.id);
    // The first submit already stored this answer.
    s.answers.push({
      id: s.nextAnswerId++,
      questionId: q.id,
      sessionId: session.id,
      answerText: "First submit.",
      answeredAt: new Date(),
    });
    const r = await call("POST", `/${session.id}/answer`, {
      user: USER,
      body: { answerText: "Second submit." },
    });
    expect(r.statusCode).toBe(409);
    expect(r.body.error).toMatch(/already submitted/i);
    expect(s.sessions[0].status).toBe("awaiting_answer");
    expect(s.answers).toHaveLength(1);
  });
});
