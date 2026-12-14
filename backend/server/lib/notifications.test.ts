/**
 * Tests for createNotification (server/lib/notifications.ts).
 *
 * The DB is faked (in-memory store, no MySQL, no env vars needed).
 * server/lib/email.ts does NOT exist in this tree yet (owned by the H-5
 * batch), so these tests pin the specified behaviour for that case:
 * the email attempt fails silently and the in-app row is still created.
 * The email-success path (a real email module + SMTP) cannot be tested
 * until the H-5 batch lands — see the report; it is BLOCKED, not PASS.
 *
 * The fake evaluates eq() where() conditions for real (same Column +
 * Param chunk parsing as notifications.test.ts), so the email lookup by
 * user id is genuinely exercised.
 *
 * Run: pnpm test
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Column, getTableName } from "drizzle-orm";

const mail = vi.hoisted(() => ({ configured: false, sent: [] as unknown[][] }));
vi.mock("./email.js", () => ({
  isEmailConfigured: () => mail.configured,
  sendMail: async (...args: unknown[]) => {
    mail.sent.push(args);
  },
}));

vi.mock("../../drizzle/db.js", () => {
  const store = {
    notifications: [] as Record<string, any>[],
    users: [] as Record<string, any>[],
    nextId: 1,
  };

  function tableName(t: unknown): string {
    try {
      return getTableName(t as any);
    } catch {
      return "unknown";
    }
  }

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
        if (pendingCol !== null) {
          if (row[pendingCol] !== ch.value) ok = false;
          pendingCol = null;
        }
        continue;
      }
      if (ch && Array.isArray(ch.queryChunks)) {
        if (!evalCondition(ch, row)) ok = false;
        continue;
      }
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

  function rowsFor(table: unknown): Record<string, any>[] {
    const name = tableName(table);
    if (name === "notifications") return store.notifications;
    if (name === "users") return store.users;
    return [];
  }

  const db = {
    select: () => ({
      from: (table: unknown) => chain(rowsFor(table)),
    }),
    insert: (table: unknown) => ({
      values: (v: Record<string, any>) => {
        const row = {
          id: store.nextId++,
          isRead: false,
          createdAt: new Date(),
          ...v,
        };
        rowsFor(table).push(row);
        return {
          $returningId: () => Promise.resolve([{ id: row.id }]),
        };
      },
    }),
    update: (table: unknown) => ({
      set: (patch: Record<string, any>) => ({
        where(cond: any) {
          for (const r of rowsFor(table)) {
            if (evalCondition(cond, r)) Object.assign(r, patch);
          }
          return Promise.resolve([]);
        },
      }),
    }),
  };
  return { db, __notifHelperStore: store };
});

import { createNotification } from "./notifications.js";

async function store() {
  const mod = (await import("../../drizzle/db.js")) as any;
  return mod.__notifHelperStore as {
    notifications: Record<string, any>[];
    users: Record<string, any>[];
    nextId: number;
  };
}

/** The mocked db itself (distinct from the store it writes into). */
async function fakeDb() {
  const mod = (await import("../../drizzle/db.js")) as any;
  return mod.db;
}

beforeEach(async () => {
  const s = await store();
  s.notifications.length = 0;
  s.users.length = 0;
  s.nextId = 1;
  s.users.push({ id: 1, email: "alice@example.com", name: "Alice" });
  s.users.push({ id: 2, email: "bob@example.com", name: "Bob" });
});

describe("createNotification", () => {
  it("inserts an unread row for the given user and returns its id", async () => {
    const s = await store();
    const id = await createNotification(await fakeDb(), {
      userId: 1,
      type: "interview_completed",
      title: "Interview completed",
      body: "Your mock interview is complete.",
    });
    expect(id).toBe(1);
    expect(s.notifications).toHaveLength(1);
    expect(s.notifications[0]).toMatchObject({
      id: 1,
      userId: 1,
      type: "interview_completed",
      title: "Interview completed",
      body: "Your mock interview is complete.",
      isRead: false,
    });
    expect(s.notifications[0].createdAt).toBeInstanceOf(Date);
  });

  it("creates rows for different users independently", async () => {
    const s = await store();
    await createNotification(await fakeDb(), {
      userId: 1,
      type: "role_changed",
      title: "Your role was changed",
      body: "An administrator changed your role to \"admin\".",
    });
    await createNotification(await fakeDb(), {
      userId: 2,
      type: "role_changed",
      title: "Your role was changed",
      body: "An administrator changed your role to \"user\".",
    });
    expect(s.notifications.map((n) => n.userId)).toEqual([1, 2]);
  });

  it("ERR-02 fix: emails the copy with sendMail(to, subject, text) when SMTP is set", async () => {
    mail.configured = true;
    mail.sent = [];
    try {
      await createNotification(await fakeDb(), {
        userId: 1,
        type: "interview_completed",
        title: "Interview completed",
        body: "Your mock interview is complete.",
      });
      expect(mail.sent).toEqual([["alice@example.com", "Interview completed", "Your mock interview is complete."]]);
    } finally {
      mail.configured = false;
    }
  });

  it("still creates the in-app row when SMTP is not configured", async () => {
    // No SMTP: no email is attempted, the notification still stands.
    const s = await store();
    const id = await createNotification(await fakeDb(), {
      userId: 1,
      type: "interview_completed",
      title: "Interview completed",
      body: "Your mock interview is complete.",
    });
    expect(id).toBe(1);
    expect(s.notifications).toHaveLength(1);
  });

  it("still creates the row when the user has no email on file", async () => {
    const s = await store();
    s.users.length = 0; // no user rows at all
    const id = await createNotification(await fakeDb(), {
      userId: 99,
      type: "interview_completed",
      title: "Interview completed",
      body: "Your mock interview is complete.",
    });
    expect(id).toBe(1);
    expect(s.notifications).toHaveLength(1);
  });
});
