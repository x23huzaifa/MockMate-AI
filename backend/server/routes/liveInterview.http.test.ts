/**
 * Real-HTTP test for the live interview turn stream.
 *
 * The other route tests use a fake req/res. This file runs the router on
 * a real Express server and reads the SSE reply with fetch, exactly like
 * the browser does, so headers, streaming and the "browser left" check
 * are exercised for real.
 *
 * Background (fix 2026-11-22): the route used to watch the REQUEST
 * "close" event. On Node 16+ that event fires a few milliseconds after
 * the body is read, so a fast handler could treat a live browser as gone
 * and drop the reply. The route now watches the RESPONSE "close" event.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

const db = {
  cvs: [] as Record<string, any>[],
  sessions: [] as Record<string, any>[],
  turns: [] as Record<string, any>[],
  nextSession: 1,
  nextTurn: 1,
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
  deleteTurn: async (id: number) => {
    db.turns = db.turns.filter((t) => t.id !== id);
  },
  isSessionFinished: async () => false,
}));

vi.mock("../middleware/requireAuth.js", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: 1, role: "user" };
    next();
  },
}));

vi.mock("../ai/config.js", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  return {
    ...real,
    isGeminiConfigured: () => true,
    resolveAiConfig: () => ({ provider: "gemini", model: "gemini-3.5-flash", apiKey: "x" }),
  };
});

// Behaves like the real provider: Gemini answers after a short delay and
// the provider stops early when the route says the browser left.
const mockStream = vi.fn(
  async (
    _prompt: string,
    _system: string,
    onDelta: (t: string) => void,
    opts: { isAborted?: () => boolean } = {}
  ) => {
    await new Promise((r) => setTimeout(r, 60));
    if (opts.isAborted?.()) return "";
    onDelta("Hello Huzaifa. ");
    await new Promise((r) => setTimeout(r, 20));
    if (opts.isAborted?.()) return "";
    onDelta("Tell me about yourself?");
    return "Hello Huzaifa. Tell me about yourself?";
  }
);
vi.mock("../ai/liveInterviewProvider.js", () => ({
  streamInterviewerReply: (...a: any[]) => (mockStream as any)(...a),
  analyzeSkillGapRaw: async () => "",
}));

import router, { liveInterviewLimiter } from "./liveInterview.js";

let server: Server;
let base = "";

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/v1/live-interview", router);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/live-interview`;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

beforeEach(() => {
  db.cvs = [
    {
      id: 10,
      userId: 1,
      status: "ready",
      parsedJson: { name: "Muhammad Huzaifa", skills: ["JavaScript", "React"], education: [] },
      userCorrectedJson: null,
    },
  ];
  db.sessions = [];
  db.turns = [];
  db.nextSession = 1;
  db.nextTurn = 1;
  mockStream.mockClear();
  liveInterviewLimiter.reset();
});

function parseFrames(body: string): Array<{ event: string; data: any }> {
  return body
    .split("\n\n")
    .filter(Boolean)
    .map((block) => ({
      event: /event: (.+)/.exec(block)?.[1] ?? "",
      data: JSON.parse(/data: (.+)/.exec(block)?.[1] ?? "null"),
    }));
}

async function post(path: string, body: unknown): Promise<Response> {
  return fetch(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify(body),
  });
}

describe("live interview over real HTTP", () => {
  it("streams the interviewer's opening line and saves it", async () => {
    const s = await post("/sessions", { cvId: 10 });
    expect(s.status).toBe(201);
    const { sessionId } = (await s.json()) as { sessionId: number };

    const r = await post(`/sessions/${sessionId}/turn`, { cvId: 10, content: "", urduVoice: false });
    expect(r.status).toBe(200);
    const frames = parseFrames(await r.text());
    const text = frames.filter((f) => f.event === "delta").map((f) => f.data.text).join("");
    expect(text).toBe("Hello Huzaifa. Tell me about yourself?");
    expect(frames.at(-1)?.event).toBe("done");
    expect(db.turns.map((t) => t.role)).toEqual(["assistant"]);
  });

  it("answers a candidate turn too (the step that failed on the laptop)", async () => {
    const { sessionId } = (await (await post("/sessions", { cvId: 10 })).json()) as { sessionId: number };
    await (await post(`/sessions/${sessionId}/turn`, { cvId: 10, content: "", urduVoice: false })).text();
    const r = await post(`/sessions/${sessionId}/turn`, {
      cvId: 10,
      content: "I am a computer science student.",
      urduVoice: false,
    });
    const frames = parseFrames(await r.text());
    expect(frames.some((f) => f.event === "delta")).toBe(true);
    expect(frames.at(-1)?.event).toBe("done");
    expect(db.turns.map((t) => t.role)).toEqual(["assistant", "user", "assistant"]);
  });
});
