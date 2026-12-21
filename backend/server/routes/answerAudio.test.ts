/**
 * Real-HTTP tests for the answer replay API (server/routes/answerAudio.ts).
 *
 * Faked: requireAuth (the test user comes from an "x-test-user" header)
 * and the live interview store (sessions list). Real: Express, the raw
 * body reader and its 2 MB cap, the ownership gate, files on a temp disk.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

const sessions: Array<{ id: number; userId: number; title: string }> = [];

vi.mock("../lib/liveInterviewStore.js", () => ({
  loadCandidateGoal: async () => "",
  findSession: async (id: number) => sessions.find((s) => s.id === id) ?? null,
}));

vi.mock("../middleware/requireAuth.js", () => ({
  requireAuth: (req: any, res: any, next: any) => {
    const id = Number(req.headers["x-test-user"]);
    if (!id) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    req.user = { id, role: "user" };
    next();
  },
}));

import { createAnswerAudioRouter } from "./answerAudio.js";

const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(100, 7)]);
const OGG = Buffer.concat([Buffer.from("OggS"), Buffer.alloc(100, 8)]);

let root = "";
let server: Server;
let base = "";

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "mm-answer-route-"));
  const app = express();
  app.use(express.json());
  app.use("/api/v1/answer-audio", createAnswerAudioRouter(root));
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/answer-audio`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fs.rm(root, { recursive: true, force: true });
});

beforeEach(async () => {
  sessions.length = 0;
  sessions.push(
    { id: 10, userId: 1, title: "Live interview — Huzaifa" },
    { id: 11, userId: 2, title: "Live interview — Ali" },
    { id: 12, userId: 1, title: "My career chat" } // not a live interview
  );
  await fs.rm(path.join(root, "1"), { recursive: true, force: true });
  await fs.rm(path.join(root, "2"), { recursive: true, force: true });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

function put(url: string, body: Buffer, type: string, user = 1) {
  return fetch(`${base}${url}`, {
    method: "PUT",
    headers: { "content-type": type, "x-test-user": String(user) },
    body: new Uint8Array(body),
  });
}
const get = (url: string, user = 1) => fetch(`${base}${url}`, { headers: { "x-test-user": String(user) } });
const del = (url: string, user = 1) => fetch(`${base}${url}`, { method: "DELETE", headers: { "x-test-user": String(user) } });

describe("answer audio routes", () => {
  it("401 without a session cookie", async () => {
    const r = await fetch(`${base}/10`);
    expect(r.status).toBe(401);
  });

  it("upload → list → play → delete (owner)", async () => {
    const up = await put("/10/0", WEBM, "audio/webm;codecs=opus");
    expect(up.status).toBe(201);
    expect(await up.json()).toEqual({ index: 0, type: "webm", bytes: WEBM.length });
    expect((await put("/10/3", OGG, "audio/ogg")).status).toBe(201);

    const list = await get("/10");
    expect(await list.json()).toEqual({ indexes: [0, 3] });

    const play = await get("/10/3");
    expect(play.status).toBe(200);
    expect(play.headers.get("content-type")).toBe("audio/ogg");
    expect(play.headers.get("cache-control")).toBe("private, no-store");
    expect(Buffer.from(await play.arrayBuffer())).toEqual(OGG);

    expect(await (await del("/10/0")).json()).toEqual({ deleted: true });
    expect(await (await get("/10")).json()).toEqual({ indexes: [3] });
    expect((await get("/10/0")).status).toBe(404);

    expect(await (await del("/10")).json()).toEqual({ deleted: 1 });
    expect(await (await get("/10")).json()).toEqual({ indexes: [] });
  });

  it("someone else's session, a non-interview chat or a missing session → 404", async () => {
    expect((await put("/11/0", WEBM, "audio/webm")).status).toBe(404);
    expect((await get("/11")).status).toBe(404);
    expect((await del("/11")).status).toBe(404);
    expect((await put("/12/0", WEBM, "audio/webm")).status).toBe(404);
    expect((await get("/999")).status).toBe(404);
    // Owner B's clip is invisible to A.
    expect((await put("/11/0", WEBM, "audio/webm", 2)).status).toBe(201);
    expect((await get("/11/0", 1)).status).toBe(404);
    expect((await get("/11/0", 2)).status).toBe(200);
  });

  it("413 when the clip is over 2 MB", async () => {
    const big = Buffer.concat([WEBM, Buffer.alloc(2 * 1024 * 1024)]);
    const r = await put("/10/0", big, "audio/webm");
    expect(r.status).toBe(413);
    expect((await r.json()).error).toMatch(/too large/);
    expect(await (await get("/10")).json()).toEqual({ indexes: [] });
  });

  it("415 for a non-audio type, 400 when bytes are not real audio", async () => {
    expect((await put("/10/0", WEBM, "application/octet-stream")).status).toBe(415);
    expect((await put("/10/0", WEBM, "audio/wav")).status).toBe(415);
    expect((await put("/10/0", Buffer.from("%PDF-1.7 pretending to be audio"), "audio/webm")).status).toBe(400);
    expect((await put("/10/0", OGG, "audio/webm")).status).toBe(400); // type does not match bytes
  });

  it("rejects traversal and bad indexes", async () => {
    for (const url of ["/10/40", "/10/-1", "/10/..", "/10/%2e%2e", "/..%2f1/0", "/10/0.5", "/abc"]) {
      const r = await put(url, WEBM, "audio/webm");
      expect([400, 404]).toContain(r.status);
    }
    // nothing was written anywhere
    expect(await fs.readdir(root)).toEqual([]);
  });
});
