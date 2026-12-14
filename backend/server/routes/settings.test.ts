/**
 * Route tests for server/routes/settings.ts — Batch F endpoints
 * (communication profile + memory).
 *
 * Same harness as server/routes/password.test.ts: the DB is the shared
 * in-memory fake (server/routes/fakeDbHelper.ts, extended in Batch F
 * for the two new tables) and requireAuth is stubbed to read
 * req.__testUser. No MySQL, no network.
 *
 * Run: pnpm test
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../drizzle/db.js", async () => {
  const { createFakeDb } = await import("./fakeDbHelper.js");
  return createFakeDb();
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

import router from "./settings.js";
import type { FakeStore } from "./fakeDbHelper.js";

const USER_A = { id: 1, role: "user" };

async function store(): Promise<FakeStore> {
  const mod = (await import("../../drizzle/db.js")) as unknown as {
    __testStore: FakeStore;
  };
  return mod.__testStore;
}

function req(
  method: string,
  url: string,
  opts: { user?: any; body?: any } = {}
): any {
  return {
    method,
    url,
    params: {},
    query: {},
    body: opts.body,
    cookies: {},
    headers: {},
    ip: "127.0.0.1",
    protocol: "http",
    get: (_h: string) => "localhost:3100",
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

beforeEach(async () => {
  const s = await store();
  s.communicationProfiles.length = 0;
  s.memoryItems.length = 0;
  s.nextMemoryId = 1;
});

async function seedMemoryItem(
  userId: number,
  overrides: Record<string, any> = {}
): Promise<number> {
  const s = await store();
  const id = s.nextMemoryId++;
  s.memoryItems.push({
    id,
    userId,
    kind: "note",
    title: "Seeded memory",
    content: "Seeded content.",
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  });
  return id;
}

describe("GET /communication-profile", () => {
  it("returns the defaults when no row exists", async () => {
    const r = await call("GET", "/communication-profile", { user: USER_A });
    expect(r.statusCode).toBe(200);
    expect(r.body.profile).toEqual({
      chatLanguage: "en",
      languageMix: "single",
      responseLength: "balanced",
      tone: "friendly",
      technicalDetail: "balanced",
      speechRate: 1,
      preferredVoiceName: null,
    });
  });

  it("returns 401 when unauthenticated", async () => {
    const r = await call("GET", "/communication-profile", {});
    expect(r.statusCode).toBe(401);
  });
});

describe("PUT /communication-profile", () => {
  it("inserts then updates, and reads back what was saved", async () => {
    const first = await call("PUT", "/communication-profile", {
      user: USER_A,
      body: { tone: "formal", speechRate: 1.25 },
    });
    expect(first.statusCode).toBe(200);
    expect(first.body.profile.tone).toBe("formal");
    expect(first.body.profile.speechRate).toBe(1.25);
    // Defaults are untouched by a partial update.
    expect(first.body.profile.chatLanguage).toBe("en");

    const second = await call("PUT", "/communication-profile", {
      user: USER_A,
      body: { tone: "encouraging", preferredVoiceName: "Google US English" },
    });
    expect(second.statusCode).toBe(200);
    expect(second.body.profile.tone).toBe("encouraging");
    expect(second.body.profile.speechRate).toBe(1.25);
    expect(second.body.profile.preferredVoiceName).toBe("Google US English");

    const s = await store();
    expect(s.communicationProfiles).toHaveLength(1);
  });

  it("clears the voice choice with null or an empty string", async () => {
    await call("PUT", "/communication-profile", {
      user: USER_A,
      body: { preferredVoiceName: "Some Voice" },
    });
    const r = await call("PUT", "/communication-profile", {
      user: USER_A,
      body: { preferredVoiceName: null },
    });
    expect(r.statusCode).toBe(200);
    expect(r.body.profile.preferredVoiceName).toBeNull();
  });

  it("rejects an invalid tone and an out-of-range speech rate", async () => {
    const badTone = await call("PUT", "/communication-profile", {
      user: USER_A,
      body: { tone: "sassy" },
    });
    expect(badTone.statusCode).toBe(400);
    const badRate = await call("PUT", "/communication-profile", {
      user: USER_A,
      body: { speechRate: 3 },
    });
    expect(badRate.statusCode).toBe(400);
    const empty = await call("PUT", "/communication-profile", {
      user: USER_A,
      body: {},
    });
    expect(empty.statusCode).toBe(400);
  });

  it("returns 401 when unauthenticated", async () => {
    const r = await call("PUT", "/communication-profile", {
      body: { tone: "formal" },
    });
    expect(r.statusCode).toBe(401);
  });
});

describe("memory CRUD", () => {
  it("creates, lists, and returns the created item", async () => {
    const created = await call("POST", "/memory", {
      user: USER_A,
      body: {
        kind: "preference",
        title: "Short answers",
        content: "I prefer short, direct feedback.",
      },
    });
    expect(created.statusCode).toBe(201);
    expect(created.body.item.id).toBe(1);
    expect(created.body.item.kind).toBe("preference");

    const list = await call("GET", "/memory", { user: USER_A });
    expect(list.statusCode).toBe(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].title).toBe("Short answers");
  });

  it("rejects secret-looking content and invalid kinds", async () => {
    const secret = await call("POST", "/memory", {
      user: USER_A,
      body: {
        kind: "note",
        title: "My key",
        content: "GEMINI_API_KEY=AIzaSyD1234567890abcdef",
      },
    });
    expect(secret.statusCode).toBe(400);
    expect(secret.body.error).toMatch(/secret/i);

    const badKind = await call("POST", "/memory", {
      user: USER_A,
      body: { kind: "password", title: "t", content: "c" },
    });
    expect(badKind.statusCode).toBe(400);
  });

  it("edits my own item and 404s for another user's item", async () => {
    const mine = await seedMemoryItem(1, { title: "Mine" });
    const theirs = await seedMemoryItem(2, { title: "Theirs" });

    const edited = await call("PATCH", `/memory/${mine}`, {
      user: USER_A,
      body: { title: "Mine, edited" },
    });
    expect(edited.statusCode).toBe(200);
    expect(edited.body.item.title).toBe("Mine, edited");

    const foreign = await call("PATCH", `/memory/${theirs}`, {
      user: USER_A,
      body: { title: "Hijacked" },
    });
    expect(foreign.statusCode).toBe(404);
    expect(foreign.body.error).toBe("Memory item not found.");

    const s = await store();
    expect(
      s.memoryItems.find((i) => i.id === theirs)?.title
    ).toBe("Theirs");
  });

  it("hard-deletes one item, and delete-all empties the list", async () => {
    const first = await seedMemoryItem(1, { title: "One" });
    await seedMemoryItem(1, { title: "Two" });

    const deleted = await call("DELETE", `/memory/${first}`, {
      user: USER_A,
    });
    expect(deleted.statusCode).toBe(200);
    let list = await call("GET", "/memory", { user: USER_A });
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].title).toBe("Two");

    const all = await call("DELETE", "/memory", { user: USER_A });
    expect(all.statusCode).toBe(200);
    list = await call("GET", "/memory", { user: USER_A });
    expect(list.body.items).toHaveLength(0);
    const s = await store();
    expect(s.memoryItems).toHaveLength(0);
  });

  it("404s when deleting another user's item (and keeps it)", async () => {
    const theirs = await seedMemoryItem(2, { title: "Theirs" });
    const r = await call("DELETE", `/memory/${theirs}`, { user: USER_A });
    expect(r.statusCode).toBe(404);
    const s = await store();
    expect(s.memoryItems).toHaveLength(1);
  });

  it("404s for a missing item id", async () => {
    const r = await call("DELETE", "/memory/999", { user: USER_A });
    expect(r.statusCode).toBe(404);
  });

  it("returns 401 for memory endpoints when unauthenticated", async () => {
    expect((await call("GET", "/memory", {})).statusCode).toBe(401);
    expect(
      (await call("POST", "/memory", {
        body: { kind: "note", title: "t", content: "c" },
      })).statusCode
    ).toBe(401);
  });
});

describe("GET /memory/context", () => {
  it("returns empty context when there is nothing to remember", async () => {
    const r = await call("GET", "/memory/context", { user: USER_A });
    expect(r.statusCode).toBe(200);
    expect(r.body.context).toBe("");
  });

  it("includes my explicit items in the context", async () => {
    await seedMemoryItem(1, {
      kind: "goal",
      title: "Frontend role",
      content: "Practising for frontend interviews.",
    });
    const r = await call("GET", "/memory/context", { user: USER_A });
    expect(r.statusCode).toBe(200);
    expect(r.body.context).toContain("[goal] Frontend role");
    expect(r.body.context).toContain("Practising for frontend interviews.");
  });

  it("does not leak another user's items into my context", async () => {
    await seedMemoryItem(2, {
      kind: "note",
      title: "Secret plan",
      content: "Not yours.",
    });
    const r = await call("GET", "/memory/context", { user: USER_A });
    expect(r.statusCode).toBe(200);
    expect(r.body.context).not.toContain("Secret plan");
  });
});
