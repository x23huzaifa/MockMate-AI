/**
 * Tests for GET /api/v1/practice-streak (server/routes/practiceStreak.ts).
 *
 * Faked: the database (an in-memory live_interview_results list — no
 * MySQL) and requireAuth (req.__testUser). Real: the router, the store
 * query (its eq(userId) filter is applied by the fake) and the streak maths.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = { results: [] as Array<{ userId: number; createdAt: Date }>, fail: false };

/** Pull eq(column, value) pairs out of a drizzle condition (same idea as fakeDbHelper.ts). */
function eqPairs(sql: any, out: Array<{ col: string; val: unknown }> = []) {
  const chunks = sql?.queryChunks;
  if (!Array.isArray(chunks)) return out;
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    if (c && Array.isArray(c.queryChunks)) eqPairs(c, out);
    else if (c && typeof c.name === "string") {
      const v = chunks.slice(i + 1).find((x: any) => x && "value" in x && !Array.isArray(x.value));
      if (v) out.push({ col: c.name, val: v.value });
    }
  }
  return out;
}

vi.mock("../../drizzle/db.js", () => ({
  db: {
    select: () => ({
      from: () => {
        let rows = [...store.results];
        const c: any = {
          where(cond: unknown) {
            const pairs = eqPairs(cond);
            rows = rows.filter((r: any) => pairs.every((p) => r[p.col] === p.val));
            return c;
          },
          orderBy: () => c,
          limit(n: number) {
            rows = rows.slice(0, n);
            return c;
          },
          then(res: (v: unknown) => void, rej: (e: unknown) => void) {
            if (store.fail) return Promise.reject(new Error("db down")).then(res, rej);
            return Promise.resolve(rows.map((r) => ({ createdAt: r.createdAt }))).then(res, rej);
          },
        };
        return c;
      },
    }),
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

import router from "./practiceStreak.js";
import { listFinishedDates } from "../lib/practiceStreakStore.js";

function call(user?: { id: number; role: string }): Promise<any> {
  return new Promise((resolve, reject) => {
    const r: any = {
      statusCode: 200,
      body: null,
      headers: {} as Record<string, string>,
      headersSent: false,
      status(c: number) {
        r.statusCode = c;
        return r;
      },
      set(k: string, v: string) {
        r.headers[k] = v;
        return r;
      },
      json(o: any) {
        r.body = o;
        r.headersSent = true;
        resolve(r);
        return r;
      },
    };
    (router as any).handle(
      { method: "GET", url: "/", params: {}, query: {}, headers: {}, cookies: {}, __testUser: user },
      r,
      (err: any) => (err ? reject(err) : resolve(r))
    );
  });
}

const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => {
  store.results = [];
  store.fail = false;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /practice-streak", () => {
  it("401 without a session", async () => {
    const r = await call();
    expect(r.statusCode).toBe(401);
  });

  it("no finished interviews → 0, not practised today", async () => {
    const r = await call({ id: 1, role: "user" });
    expect(r.statusCode).toBe(200);
    expect(r.body).toEqual({ streakDays: 0, practicedToday: false, lastPracticeDate: null });
    expect(r.headers["Cache-Control"]).toBe("private, no-store");
  });

  it("counts only this user's results", async () => {
    const now = Date.now();
    store.results.push(
      { userId: 1, createdAt: new Date(now) },
      { userId: 1, createdAt: new Date(now - DAY) },
      { userId: 2, createdAt: new Date(now - 2 * DAY) },
      { userId: 2, createdAt: new Date(now - 3 * DAY) }
    );
    const r = await call({ id: 1, role: "user" });
    expect(r.body.practicedToday).toBe(true);
    expect(r.body.streakDays).toBe(2);
    const other = await call({ id: 3, role: "user" });
    expect(other.body.streakDays).toBe(0);
  });

  it("DB error → generic 500, no details leaked", async () => {
    store.fail = true;
    const r = await call({ id: 1, role: "user" });
    expect(r.statusCode).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain("db down");
  });
});

describe("listFinishedDates", () => {
  it("returns Date objects for the given user only", async () => {
    const d = new Date("2026-11-29T07:00:00Z");
    store.results.push({ userId: 5, createdAt: d }, { userId: 6, createdAt: new Date() });
    expect(await listFinishedDates(5)).toEqual([d]);
  });
});
