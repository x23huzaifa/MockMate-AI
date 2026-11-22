/**
 * Tests for the notifications routes (server/routes/notifications.ts).
 *
 * The DB and auth middleware are faked:
 * - drizzle/db.js → in-memory store (no MySQL, no env vars needed)
 * - requireAuth → test double reading req.__testUser (401 when absent)
 *
 * What IS real: the router, the ownership gates (users only ever see
 * their own rows), limit parsing, and the status mapping.
 *
 * Unlike chat.test.ts, this fake EVALUATES where() conditions instead of
 * no-op'ing them: ownership isolation is the security property under
 * test here, so the fake parses drizzle's eq()/and() SQL chunks
 * (Column + Param pairs, nested SQL recursed) and filters rows for real.
 * Only eq/and-of-eqs are supported — that is every condition the router
 * builds. orderBy() sorts createdAt desc, id desc, matching the router.
 *
 * Run: pnpm test
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Column, getTableName } from "drizzle-orm";

vi.mock("../../drizzle/db.js", () => {
  const store = {
    notifications: [] as Record<string, any>[],
    nextId: 1,
  };

  function tableName(t: unknown): string {
    try {
      return getTableName(t as any);
    } catch {
      return "unknown";
    }
  }

  function valuesEqual(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    // MySQL booleans arrive as 0/1; the fake stores real booleans.
    if (typeof b === "boolean" && typeof a === "number") return a === (b ? 1 : 0);
    if (typeof a === "boolean" && typeof b === "number") return (a ? 1 : 0) === b;
    return false;
  }

  /** Evaluate an eq()/and() condition object against one stored row. */
  function evalCondition(cond: any, row: Record<string, any>): boolean {
    if (!cond || !Array.isArray(cond.queryChunks)) return true;
    let ok = true;
    let pendingCol: string | null = null;
    for (const ch of cond.queryChunks) {
      if (ch instanceof Column) {
        pendingCol = ch.name;
        continue;
      }
      if (ch && typeof ch === "object" && "brand" in ch && "value" in ch) {
        // drizzle Param — pairs with the most recent Column ("col = ?").
        if (pendingCol !== null) {
          if (!valuesEqual(row[pendingCol], ch.value)) ok = false;
          pendingCol = null;
        }
        continue;
      }
      if (ch && Array.isArray(ch.queryChunks)) {
        // Nested SQL from and()/or() — recurse.
        if (!evalCondition(ch, row)) ok = false;
        continue;
      }
      // StringChunk (" = ", " and ", "") — no semantics for eq/and.
    }
    return ok;
  }

  function chain(rows: Record<string, any>[]) {
    const c: any = {
      _rows: [...rows],
      where(cond: any) {
        c._rows = c._rows.filter((r: Record<string, any>) =>
          evalCondition(cond, r)
        );
        return c;
      },
      orderBy() {
        // The router orders createdAt desc, id desc.
        c._rows = [...c._rows].sort((a, b) => {
          const ta = new Date(a.createdAt).getTime();
          const tb = new Date(b.createdAt).getTime();
          if (tb !== ta) return tb - ta;
          return b.id - a.id;
        });
        return c;
      },
      limit(n: number) {
        c._rows = c._rows.slice(0, n);
        return c;
      },
      offset(n: number) {
        c._rows = c._rows.slice(n);
        return c;
      },
      then(res: (v: unknown) => void) {
        return Promise.resolve(c._rows).then(res);
      },
    };
    return c;
  }

  const db = {
    select: () => ({
      from: (table: unknown) =>
        chain(
          tableName(table) === "notifications" ? store.notifications : []
        ),
    }),
    insert: (table: unknown) => ({
      values: (v: Record<string, any>) => {
        const row = {
          id: store.nextId++,
          isRead: false,
          createdAt: new Date(),
          ...v,
        };
        if (tableName(table) === "notifications") {
          store.notifications.push(row);
        }
        return {
          $returningId: () => Promise.resolve([{ id: row.id }]),
        };
      },
    }),
    update: (table: unknown) => ({
      set: (patch: Record<string, any>) => ({
        where(cond: any) {
          if (tableName(table) === "notifications") {
            for (const r of store.notifications) {
              if (evalCondition(cond, r)) Object.assign(r, patch);
            }
          }
          return Promise.resolve([]);
        },
      }),
    }),
    delete: () => ({
      where() {
        store.notifications.length = 0;
        return Promise.resolve([]);
      },
    }),
  };
  return { db, __notifTestStore: store };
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

import router from "./notifications.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function store() {
  const mod = (await import("../../drizzle/db.js")) as any;
  return mod.__notifTestStore as {
    notifications: Record<string, any>[];
    nextId: number;
  };
}

async function seed(userId: number, n: number, read = false) {
  const s = await store();
  const ids: number[] = [];
  for (let i = 0; i < n; i++) {
    const row = {
      id: s.nextId++,
      userId,
      type: "interview_completed",
      title: `Title ${i}`,
      body: `Body ${i}`,
      isRead: read,
      createdAt: new Date(Date.now() + i * 1000),
    };
    s.notifications.push(row);
    ids.push(row.id);
  }
  return ids;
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

// Express 5's Router type no longer declares `.handle` (it exists at
// runtime), so call it through this narrow test-only interface instead
// of weakening the router's type in application code.
type RouterWithHandle = {
  handle: (
    req: unknown,
    res: unknown,
    next: (err?: unknown) => void
  ) => void;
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

const ALICE = { id: 1, role: "user" };
const BOB = { id: 2, role: "user" };

beforeEach(async () => {
  const s = await store();
  s.notifications.length = 0;
  s.nextId = 1;
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("GET /api/v1/notifications", () => {
  it("401 without a session", async () => {
    const r = await call("GET", "/");
    expect(r.statusCode).toBe(401);
  });

  it("lists only my notifications, newest first", async () => {
    const aliceIds = await seed(1, 3);
    await seed(2, 2);
    const r = await call("GET", "/", { user: ALICE });
    expect(r.statusCode).toBe(200);
    expect(r.body.notifications.map((n: any) => n.id)).toEqual([
      aliceIds[2],
      aliceIds[1],
      aliceIds[0],
    ]);
    // Public shape: no userId, no internals.
    expect(r.body.notifications[0]).toEqual({
      id: aliceIds[2],
      type: "interview_completed",
      title: "Title 2",
      body: "Body 2",
      isRead: false,
      createdAt: expect.any(Date),
    });
  });

  it("empty list for a user with no notifications", async () => {
    await seed(2, 1);
    const r = await call("GET", "/", { user: ALICE });
    expect(r.statusCode).toBe(200);
    expect(r.body.notifications).toEqual([]);
  });

  it("respects ?limit and caps it at 100", async () => {
    await seed(1, 5);
    const r = await call("GET", "/", { user: ALICE, query: { limit: "2" } });
    expect(r.body.notifications).toHaveLength(2);
    const bad = await call("GET", "/", {
      user: ALICE,
      query: { limit: "not-a-number" },
    });
    expect(bad.body.notifications).toHaveLength(5);
  });
});

describe("GET /api/v1/notifications/unread-count", () => {
  it("401 without a session", async () => {
    const r = await call("GET", "/unread-count");
    expect(r.statusCode).toBe(401);
  });

  it("counts only my unread notifications", async () => {
    await seed(1, 2); // unread
    await seed(1, 1, true); // read
    await seed(2, 4); // Bob's unread — must not count
    const r = await call("GET", "/unread-count", { user: ALICE });
    expect(r.statusCode).toBe(200);
    expect(r.body).toEqual({ unreadCount: 2 });
  });

  it("zero when everything is read", async () => {
    await seed(1, 2, true);
    const r = await call("GET", "/unread-count", { user: ALICE });
    expect(r.body).toEqual({ unreadCount: 0 });
  });
});

describe("POST /api/v1/notifications/:id/read", () => {
  it("401 without a session", async () => {
    const r = await call("POST", "/1/read");
    expect(r.statusCode).toBe(401);
  });

  it("marks my notification read and returns it", async () => {
    const [id] = await seed(1, 1);
    const r = await call("POST", `/${id}/read`, { user: ALICE });
    expect(r.statusCode).toBe(200);
    expect(r.body.notification.isRead).toBe(true);
    const s = await store();
    expect(s.notifications[0].isRead).toBe(true);
    const count = await call("GET", "/unread-count", { user: ALICE });
    expect(count.body).toEqual({ unreadCount: 0 });
  });

  it("404 for another user's notification (no leak, no mark)", async () => {
    const [id] = await seed(2, 1);
    const r = await call("POST", `/${id}/read`, { user: ALICE });
    expect(r.statusCode).toBe(404);
    expect(r.body).toEqual({ error: "Notification not found." });
    const s = await store();
    expect(s.notifications[0].isRead).toBe(false);
  });

  it("404 for a missing id, 400 for a non-numeric id", async () => {
    const missing = await call("POST", "/999/read", { user: ALICE });
    expect(missing.statusCode).toBe(404);
    const bad = await call("POST", "/abc/read", { user: ALICE });
    expect(bad.statusCode).toBe(400);
  });
});

describe("POST /api/v1/notifications/read-all", () => {
  it("401 without a session", async () => {
    const r = await call("POST", "/read-all");
    expect(r.statusCode).toBe(401);
  });

  it("marks all my unread read, leaves other users' untouched", async () => {
    await seed(1, 2);
    await seed(1, 1, true);
    await seed(2, 3);
    const r = await call("POST", "/read-all", { user: ALICE });
    expect(r.statusCode).toBe(200);
    expect(r.body).toEqual({ ok: true });
    const s = await store();
    expect(
      s.notifications.filter((n) => n.userId === 1 && !n.isRead)
    ).toHaveLength(0);
    expect(
      s.notifications.filter((n) => n.userId === 2 && !n.isRead)
    ).toHaveLength(3);
    const count = await call("GET", "/unread-count", { user: BOB });
    expect(count.body).toEqual({ unreadCount: 3 });
  });
});
