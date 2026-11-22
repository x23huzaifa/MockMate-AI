/**
 * Tests for the AI chat routes (server/routes/chat.ts).
 *
 * The DB, auth middleware, and Gemini client are faked:
 * - drizzle/db.js → in-memory store (no MySQL, no env vars needed)
 * - requireAuth → test double reading req.__testUser (401 when absent)
 * - ai/chatProvider.js → vi.fn()s (no network)
 *
 * What IS real: the router, the ownership gates (ownsConversation),
 * validation, rate limiting, and the 503/429/404 status mapping.
 *
 * Test limitation (documented): the fake db's where() is a no-op, so
 * per-user list filtering is done by the DB in production and asserted
 * here only via the ownsConversation gate on :id routes, which is the
 * actual security boundary.
 *
 * Run: pnpm test
 * Status: WRITTEN, NOT EXECUTED in this environment (no node_modules here).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";

vi.mock("../../drizzle/db.js", () => {
  const store = {
    conversations: [] as Record<string, any>[],
    messages: [] as Record<string, any>[],
    cvs: [] as Record<string, any>[],
    nextConvId: 1,
    nextMsgId: 1,
    nextCvId: 1,
  };
  function tableName(t: unknown): string {
    try {
      return getTableName(t as any);
    } catch {
      return "unknown";
    }
  }
  /**
   * Task 05 (chat batch): the fake's where() now really filters. Drizzle
   * eq(col, val) arrives as a SQL object whose queryChunks are
   * [{value:[""]}, column{name}, {value:[" = "]}, {value: val},
   * {value:[""]}]; and(...) nests one SQL per clause. Extract every
   * (column, value) pair recursively and require all to match.
   */
  function extractEqPairs(
    sql: any,
    out: Array<{ col: string; val: unknown }> = []
  ): Array<{ col: string; val: unknown }> {
    const chunks = sql?.queryChunks;
    if (!Array.isArray(chunks)) return out;
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      if (!c || typeof c !== "object") continue;
      if (Array.isArray(c.queryChunks)) {
        extractEqPairs(c, out);
        continue;
      }
      if (typeof c.name === "string") {
        for (let j = i + 1; j < chunks.length; j++) {
          const v = chunks[j];
          if (!v || typeof v !== "object") continue;
          if (Array.isArray(v.queryChunks)) break;
          if ("value" in v && !Array.isArray(v.value)) {
            out.push({ col: c.name, val: v.value });
            break;
          }
        }
      }
    }
    return out;
  }
  function whereMatches(row: Record<string, any>, cond: any): boolean {
    if (!cond) return true;
    return extractEqPairs(cond).every(
      ({ col, val }) => row[col] === val
    );
  }
  function chain(rows: Record<string, any>[]) {
    const c: any = {
      _rows: [...rows],
      where(cond: any) {
        c._rows = c._rows.filter((r: Record<string, any>) =>
          whereMatches(r, cond)
        );
        return c;
      },
      orderBy() {
        // Test-fake approximation: every orderBy in chat.ts is id-desc
        // (or updatedAt-desc, which matches insertion order here).
        c._rows = [...c._rows].sort((a, b) => b.id - a.id);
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
          tableName(table) === "chat_messages"
            ? store.messages
            : tableName(table) === "cvs"
              ? store.cvs
              : store.conversations
        ),
    }),
    insert: (table: unknown) => ({
      values: (v: Record<string, any>) => {
        let insertedId: number | null = null;
        if (tableName(table) === "chat_messages") {
          insertedId = store.nextMsgId++;
          store.messages.push({
            id: insertedId,
            conversationId: v.conversationId,
            role: v.role,
            content: v.content,
            // Task 05 (H-6): the idempotency key lives on the reply row.
            idempotencyKey: v.idempotencyKey ?? null,
            createdAt: new Date(),
          });
        } else if (tableName(table) === "cvs") {
          insertedId = store.nextCvId++;
          store.cvs.push({ id: insertedId, ...v });
        } else {
          insertedId = store.nextConvId++;
          store.conversations.push({
            id: insertedId,
            userId: v.userId,
            title: v.title,
            createdAt: new Date(),
            updatedAt: new Date(),
          });
        }
        // Thenable (awaitable) that also carries $returningId(), like
        // the real drizzle insert builder.
        const result: any = Promise.resolve([]);
        result.$returningId = () =>
          Promise.resolve(
            insertedId !== null ? [{ id: insertedId }] : []
          );
        return result;
      },
    }),
    update: () => ({
      set: (patch: Record<string, any>) => ({
        where() {
          // Tests seed exactly one conversation per case.
          for (const r of store.conversations) Object.assign(r, patch);
          return Promise.resolve([]);
        },
      }),
    }),
    delete: (table: unknown) => ({
      where(cond: any) {
        if (tableName(table) === "chat_messages") {
          store.messages = store.messages.filter(
            (r) => !whereMatches(r, cond)
          );
        } else if (tableName(table) === "cvs") {
          store.cvs = store.cvs.filter((r) => !whereMatches(r, cond));
        } else {
          store.conversations = store.conversations.filter(
            (r) => !whereMatches(r, cond)
          );
        }
        return Promise.resolve([]);
      },
    }),
  };
  return { db, __chatTestStore: store };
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

const mockChatReply = vi.fn();
const mockIsChatConfigured = vi.fn();
vi.mock("../ai/chatProvider.js", () => ({
  chatReply: (...args: any[]) => mockChatReply(...args),
  isChatConfigured: (...args: any[]) => mockIsChatConfigured(...args),
}));

import router, {
  idempotencyKeyFromHeader,
  ownsConversation,
  unconfiguredBody,
  validateConversationInput,
  validateMessageInput,
} from "./chat.js";
import { chatLimiter } from "../lib/rateLimit.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function store() {
  const mod = (await import("../../drizzle/db.js")) as any;
  return mod.__chatTestStore as {
    conversations: Record<string, any>[];
    messages: Record<string, any>[];
    cvs: Record<string, any>[];
    nextConvId: number;
    nextMsgId: number;
    nextCvId: number;
  };
}

function req(
  method: string,
  url: string,
  opts: { user?: any; body?: any; query?: any; headers?: any } = {}
): any {
  return {
    method,
    url,
    params: {},
    query: opts.query ?? {},
    body: opts.body,
    cookies: {},
    headers: opts.headers ?? {},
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

const USER_A = { id: 1, role: "user" };
const USER_B = { id: 2, role: "user" };

async function seedConversation(userId: number, title = "Seeded"): Promise<number> {
  const s = await store();
  const id = s.nextConvId++;
  s.conversations.push({
    id,
    userId,
    title,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return id;
}

async function seedCv(
  userId: number,
  fields: Record<string, any> = {
    name: "Test Candidate",
    skills: ["JavaScript", "React"],
    education: ["BS Computer Science"],
    experienceYears: 2,
  }
): Promise<number> {
  const s = await store();
  const id = s.nextCvId++;
  s.cvs.push({
    id,
    userId,
    originalFilename: "cv.pdf",
    status: "ready",
    parsedJson: fields,
    userCorrectedJson: null,
  });
  return id;
}

async function seedMessage(
  conversationId: number,
  role: "user" | "assistant",
  content: string,
  idempotencyKey: string | null = null
): Promise<number> {
  const s = await store();
  const id = s.nextMsgId++;
  s.messages.push({
    id,
    conversationId,
    role,
    content,
    idempotencyKey,
    createdAt: new Date(),
  });
  return id;
}

beforeEach(async () => {
  const s = await store();
  s.conversations.length = 0;
  s.messages.length = 0;
  s.cvs.length = 0;
  s.nextConvId = 1;
  s.nextMsgId = 1;
  s.nextCvId = 1;
  chatLimiter.reset();
  mockChatReply.mockReset();
  mockIsChatConfigured.mockReset();
  mockIsChatConfigured.mockReturnValue(false);
  vi.unstubAllEnvs();
  vi.stubEnv("AI_PROVIDER", "");
  vi.stubEnv("GEMINI_API_KEY", "");
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("auth", () => {
  it("rejects unauthenticated requests with 401", async () => {
    const r = await call("POST", "/conversations", { body: {} });
    expect(r.statusCode).toBe(401);
  });

  it("rejects unauthenticated status checks with 401", async () => {
    const r = await call("GET", "/status");
    expect(r.statusCode).toBe(401);
  });
});

describe("conversations", () => {
  it("creates a conversation for the signed-in user", async () => {
    const r = await call("POST", "/conversations", {
      user: USER_A,
      body: { title: "My chat" },
    });
    expect(r.statusCode).toBe(201);
    expect(r.body.conversation.title).toBe("My chat");
    const s = await store();
    expect(s.conversations[0].userId).toBe(1);
  });

  it("lists only the requesting user's conversations", async () => {
    await seedConversation(1, "A's chat");
    const r = await call("GET", "/conversations", { user: USER_A });
    expect(r.statusCode).toBe(200);
    expect(r.body.conversations).toHaveLength(1);
  });

  it("user B cannot read user A's conversation (404, no leak)", async () => {
    const id = await seedConversation(1);
    const r = await call("GET", `/conversations/${id}`, { user: USER_B });
    expect(r.statusCode).toBe(404);
    expect(r.body.error).toBe("Conversation not found.");
  });

  it("owner can read their conversation with messages", async () => {
    const id = await seedConversation(1);
    const r = await call("GET", `/conversations/${id}`, { user: USER_A });
    expect(r.statusCode).toBe(200);
    expect(r.body.conversation.id).toBe(id);
    expect(r.body.messages).toEqual([]);
  });

  it("user B cannot delete user A's conversation", async () => {
    const id = await seedConversation(1);
    const r = await call("DELETE", `/conversations/${id}`, { user: USER_B });
    expect(r.statusCode).toBe(404);
    const s = await store();
    expect(s.conversations).toHaveLength(1);
  });

  it("owner can delete their conversation", async () => {
    const id = await seedConversation(1);
    const r = await call("DELETE", `/conversations/${id}`, { user: USER_A });
    expect(r.statusCode).toBe(200);
    const s = await store();
    expect(s.conversations).toHaveLength(0);
  });
});

describe("messages", () => {
  it("returns 503 with setup guidance when AI is not configured", async () => {
    mockIsChatConfigured.mockReturnValue(false);
    const id = await seedConversation(1);
    const r = await call("POST", `/conversations/${id}/messages`, {
      user: USER_A,
      body: { content: "Hello" },
    });
    expect(r.statusCode).toBe(503);
    expect(r.body.error).toBe("AI chat is not configured.");
    expect(r.body.hint).toContain("README.md");
    expect(mockChatReply).not.toHaveBeenCalled();
  });

  it("saves the user message, gets a reply, and auto-titles", async () => {
    mockIsChatConfigured.mockReturnValue(true);
    mockChatReply.mockResolvedValue("Here is some career advice.");
    const id = await seedConversation(1, "New chat");
    const r = await call("POST", `/conversations/${id}/messages`, {
      user: USER_A,
      body: { content: "How do I prepare for interviews?" },
    });
    expect(r.statusCode).toBe(201);
    expect(r.body.assistantMessage.content).toBe("Here is some career advice.");
    const s = await store();
    expect(s.messages).toHaveLength(2);
    expect(s.messages[0].role).toBe("user");
    expect(s.messages[1].role).toBe("assistant");
    expect(s.conversations[0].title).not.toBe("New chat");
  });

  it("rejects empty content with 400", async () => {
    mockIsChatConfigured.mockReturnValue(true);
    const id = await seedConversation(1);
    const r = await call("POST", `/conversations/${id}/messages`, {
      user: USER_A,
      body: { content: "   " },
    });
    expect(r.statusCode).toBe(400);
  });

  it("rejects oversized content with 400", async () => {
    mockIsChatConfigured.mockReturnValue(true);
    const id = await seedConversation(1);
    const r = await call("POST", `/conversations/${id}/messages`, {
      user: USER_A,
      body: { content: "x".repeat(4001) },
    });
    expect(r.statusCode).toBe(400);
  });

  it("user B cannot message in user A's conversation", async () => {
    mockIsChatConfigured.mockReturnValue(true);
    const id = await seedConversation(1);
    const r = await call("POST", `/conversations/${id}/messages`, {
      user: USER_B,
      body: { content: "hi" },
    });
    expect(r.statusCode).toBe(404);
    expect(mockChatReply).not.toHaveBeenCalled();
  });

  it("maps Gemini quota errors to 429 with a friendly message", async () => {
    mockIsChatConfigured.mockReturnValue(true);
    const { AIQuotaExceededError } = await import("../ai/errors.js");
    mockChatReply.mockRejectedValue(new AIQuotaExceededError());
    const id = await seedConversation(1);
    const r = await call("POST", `/conversations/${id}/messages`, {
      user: USER_A,
      body: { content: "hello" },
    });
    expect(r.statusCode).toBe(429);
    expect(r.body.error).toContain("AI is busy");
  });

  it("retries once on an unusable reply and succeeds on the second attempt (issue #4)", async () => {
    mockIsChatConfigured.mockReturnValue(true);
    const { AIResponseError } = await import("../ai/errors.js");
    mockChatReply
      .mockRejectedValueOnce(new AIResponseError("Gemini returned an empty reply."))
      .mockResolvedValueOnce("Here is some career advice.");
    const id = await seedConversation(1, "New chat");
    const r = await call("POST", `/conversations/${id}/messages`, {
      user: USER_A,
      body: { content: "hello" },
    });
    expect(r.statusCode).toBe(201);
    expect(r.body.assistantMessage.content).toBe("Here is some career advice.");
    expect(mockChatReply).toHaveBeenCalledTimes(2);
  });

  it("after two failed attempts, a timeout gets its own honest message (issue #4)", async () => {
    mockIsChatConfigured.mockReturnValue(true);
    const { AIResponseError } = await import("../ai/errors.js");
    mockChatReply.mockRejectedValue(
      new AIResponseError("Gemini chat timed out.")
    );
    const id = await seedConversation(1);
    const r = await call("POST", `/conversations/${id}/messages`, {
      user: USER_A,
      body: { content: "hello" },
    });
    expect(r.statusCode).toBe(502);
    expect(r.body.error).toContain("taking too long");
    expect(mockChatReply).toHaveBeenCalledTimes(2);
  });

  it("a 404 from Gemini is a config problem, not an 'unusable reply' (issue #4)", async () => {
    const { AIConfigError, mapGeminiError } = await import("../ai/errors.js");
    const err = mapGeminiError(
      Object.assign(new Error("models/gemini-3.8-flash is not found"), {
        status: 404,
      })
    );
    expect(err).toBeInstanceOf(AIConfigError);
    expect(err.message).toContain("GEMINI_MODEL");
  });

  it("enforces 30 messages/hour per user", async () => {
    mockIsChatConfigured.mockReturnValue(true);
    mockChatReply.mockResolvedValue("ok");
    const id = await seedConversation(1);
    let last: any = null;
    for (let i = 0; i < 31; i++) {
      last = await call("POST", `/conversations/${id}/messages`, {
        user: USER_A,
        body: { content: `message ${i}` },
      });
    }
    expect(last.statusCode).toBe(429);
    expect(last.headers["Retry-After"]).toBeDefined();
  });

  // --- Task 05 (H-6): transactional messages + idempotency -----------

  it("rolls the user message back when Gemini fails twice (no orphan)", async () => {
    mockIsChatConfigured.mockReturnValue(true);
    const { AIResponseError } = await import("../ai/errors.js");
    mockChatReply.mockRejectedValue(
      new AIResponseError("Gemini returned an empty reply.")
    );
    const id = await seedConversation(1);
    const r = await call("POST", `/conversations/${id}/messages`, {
      user: USER_A,
      body: { content: "hello" },
    });
    expect(r.statusCode).toBe(502);
    const s = await store();
    expect(s.messages).toHaveLength(0);
  });

  it("rolls the user message back on quota failure too", async () => {
    mockIsChatConfigured.mockReturnValue(true);
    const { AIQuotaExceededError } = await import("../ai/errors.js");
    mockChatReply.mockRejectedValue(new AIQuotaExceededError());
    const id = await seedConversation(1);
    const r = await call("POST", `/conversations/${id}/messages`, {
      user: USER_A,
      body: { content: "hello" },
    });
    expect(r.statusCode).toBe(429);
    const s = await store();
    expect(s.messages).toHaveLength(0);
  });

  it("a repeated idempotency key replays the stored reply (no duplicate, no second LLM call)", async () => {
    mockIsChatConfigured.mockReturnValue(true);
    mockChatReply.mockResolvedValue("Here is some career advice.");
    const id = await seedConversation(1, "New chat");
    const body = { content: "hello", idempotencyKey: "key-123" };
    const first = await call("POST", `/conversations/${id}/messages`, {
      user: USER_A,
      body,
    });
    expect(first.statusCode).toBe(201);
    expect(first.body.replayed).toBeUndefined();
    const second = await call("POST", `/conversations/${id}/messages`, {
      user: USER_A,
      body,
    });
    expect(second.statusCode).toBe(201);
    expect(second.body.replayed).toBe(true);
    expect(second.body.assistantMessage.id).toBe(
      first.body.assistantMessage.id
    );
    expect(mockChatReply).toHaveBeenCalledTimes(1);
    const s = await store();
    expect(s.messages).toHaveLength(2);
    expect(s.messages[1].idempotencyKey).toBe("key-123");
  });

  it("replays from the Idempotency-Key header too", async () => {
    mockIsChatConfigured.mockReturnValue(true);
    mockChatReply.mockResolvedValue("Header-key reply.");
    const id = await seedConversation(1);
    const opts = {
      user: USER_A,
      body: { content: "hello" },
      headers: { "idempotency-key": "header-key-1" },
    };
    const first = await call("POST", `/conversations/${id}/messages`, opts);
    expect(first.statusCode).toBe(201);
    const second = await call("POST", `/conversations/${id}/messages`, opts);
    expect(second.body.replayed).toBe(true);
    expect(second.body.assistantMessage.id).toBe(
      first.body.assistantMessage.id
    );
    expect(mockChatReply).toHaveBeenCalledTimes(1);
  });

  it("replays the stored reply even when AI is now unconfigured", async () => {
    mockIsChatConfigured.mockReturnValue(true);
    mockChatReply.mockResolvedValue("Stored reply.");
    const id = await seedConversation(1);
    await call("POST", `/conversations/${id}/messages`, {
      user: USER_A,
      body: { content: "hello", idempotencyKey: "key-abc" },
    });
    mockIsChatConfigured.mockReturnValue(false);
    const r = await call("POST", `/conversations/${id}/messages`, {
      user: USER_A,
      body: { content: "hello", idempotencyKey: "key-abc" },
    });
    expect(r.statusCode).toBe(201);
    expect(r.body.replayed).toBe(true);
    expect(r.body.assistantMessage.content).toBe("Stored reply.");
  });

  it("different idempotency keys are different sends", async () => {
    mockIsChatConfigured.mockReturnValue(true);
    mockChatReply.mockResolvedValue("ok");
    const id = await seedConversation(1);
    for (const key of ["key-1", "key-2"]) {
      const r = await call("POST", `/conversations/${id}/messages`, {
        user: USER_A,
        body: { content: "hello", idempotencyKey: key },
      });
      expect(r.statusCode).toBe(201);
      expect(r.body.replayed).toBeUndefined();
    }
    expect(mockChatReply).toHaveBeenCalledTimes(2);
    const s = await store();
    expect(s.messages).toHaveLength(4);
  });

  // --- Task 05 (H-4): CV context ---------------------------------------

  it("passes the owned CV's skills matrix to chatReply", async () => {
    mockIsChatConfigured.mockReturnValue(true);
    mockChatReply.mockResolvedValue("Tailored advice.");
    const convId = await seedConversation(1);
    const cvId = await seedCv(1);
    const r = await call("POST", `/conversations/${convId}/messages`, {
      user: USER_A,
      body: { content: "What jobs fit me?", cvId },
    });
    expect(r.statusCode).toBe(201);
    expect(mockChatReply).toHaveBeenCalledTimes(1);
    const opts = mockChatReply.mock.calls[0][1];
    expect(opts.cvContext).toContain("JavaScript");
    expect(opts.cvContext).toContain("React");
    expect(opts.cvContext).toContain("BS Computer Science");
  });

  it("passes no CV context when no cvId is given", async () => {
    mockIsChatConfigured.mockReturnValue(true);
    mockChatReply.mockResolvedValue("General advice.");
    const convId = await seedConversation(1);
    const r = await call("POST", `/conversations/${convId}/messages`, {
      user: USER_A,
      body: { content: "hello" },
    });
    expect(r.statusCode).toBe(201);
    expect(mockChatReply.mock.calls[0][1].cvContext).toBeUndefined();
  });

  it("returns 404 for another user's CV (no IDOR) and does not call Gemini", async () => {
    mockIsChatConfigured.mockReturnValue(true);
    const convId = await seedConversation(1);
    const cvId = await seedCv(2);
    const r = await call("POST", `/conversations/${convId}/messages`, {
      user: USER_A,
      body: { content: "hello", cvId },
    });
    expect(r.statusCode).toBe(404);
    expect(r.body.error).toBe("CV not found.");
    expect(mockChatReply).not.toHaveBeenCalled();
    const s = await store();
    expect(s.messages).toHaveLength(0);
  });

  it("returns 404 for a missing CV", async () => {
    mockIsChatConfigured.mockReturnValue(true);
    const convId = await seedConversation(1);
    const r = await call("POST", `/conversations/${convId}/messages`, {
      user: USER_A,
      body: { content: "hello", cvId: 999 },
    });
    expect(r.statusCode).toBe(404);
    expect(mockChatReply).not.toHaveBeenCalled();
  });
});

describe("regenerate", () => {
  it("replaces the last assistant reply with a fresh one", async () => {
    mockIsChatConfigured.mockReturnValue(true);
    mockChatReply.mockResolvedValue("Fresh reply.");
    const id = await seedConversation(1);
    await seedMessage(id, "user", "hello");
    const oldId = await seedMessage(id, "assistant", "Old reply.");
    const r = await call("POST", `/conversations/${id}/regenerate`, {
      user: USER_A,
      body: {},
    });
    expect(r.statusCode).toBe(201);
    expect(r.body.assistantMessage.content).toBe("Fresh reply.");
    expect(r.body.assistantMessage.id).not.toBe(oldId);
    // History sent to Gemini excludes the old reply.
    const history = mockChatReply.mock.calls[0][0];
    expect(history).toHaveLength(1);
    expect(history[0].content).toBe("hello");
    const s = await store();
    expect(s.messages).toHaveLength(2);
    expect(s.messages.map((m) => m.content)).toEqual([
      "hello",
      "Fresh reply.",
    ]);
  });

  it("keeps the old reply when Gemini fails", async () => {
    mockIsChatConfigured.mockReturnValue(true);
    const { AIResponseError } = await import("../ai/errors.js");
    mockChatReply.mockRejectedValue(
      new AIResponseError("Gemini returned an empty reply.")
    );
    const id = await seedConversation(1);
    await seedMessage(id, "user", "hello");
    await seedMessage(id, "assistant", "Old reply.");
    const r = await call("POST", `/conversations/${id}/regenerate`, {
      user: USER_A,
      body: {},
    });
    expect(r.statusCode).toBe(502);
    const s = await store();
    expect(s.messages).toHaveLength(2);
    expect(s.messages[1].content).toBe("Old reply.");
  });

  it("returns 404 when there is no assistant reply to regenerate", async () => {
    mockIsChatConfigured.mockReturnValue(true);
    const id = await seedConversation(1);
    await seedMessage(id, "user", "hello");
    const r = await call("POST", `/conversations/${id}/regenerate`, {
      user: USER_A,
      body: {},
    });
    expect(r.statusCode).toBe(404);
    expect(mockChatReply).not.toHaveBeenCalled();
  });

  it("user B cannot regenerate in user A's conversation", async () => {
    mockIsChatConfigured.mockReturnValue(true);
    const id = await seedConversation(1);
    await seedMessage(id, "user", "hello");
    await seedMessage(id, "assistant", "Old reply.");
    const r = await call("POST", `/conversations/${id}/regenerate`, {
      user: USER_B,
      body: {},
    });
    expect(r.statusCode).toBe(404);
    expect(mockChatReply).not.toHaveBeenCalled();
  });

  it("returns 503 when AI is not configured", async () => {
    mockIsChatConfigured.mockReturnValue(false);
    const id = await seedConversation(1);
    await seedMessage(id, "user", "hello");
    await seedMessage(id, "assistant", "Old reply.");
    const r = await call("POST", `/conversations/${id}/regenerate`, {
      user: USER_A,
      body: {},
    });
    expect(r.statusCode).toBe(503);
    expect(mockChatReply).not.toHaveBeenCalled();
  });
});

describe("GET /status", () => {
  it("exposes the ai block without leaking the key", async () => {
    const r = await call("GET", "/status", { user: USER_A });
    expect(r.statusCode).toBe(200);
    expect(r.body.provider).toBe("template");
    expect(r.body.configured).toBe(false);
    expect(r.body.model).toBeNull();
    expect(JSON.stringify(r.body)).not.toContain("AIza");
  });
});

describe("pure helpers", () => {
  it("ownsConversation gates on user id", () => {
    expect(ownsConversation({ userId: 1 } as any, 1)).toBe(true);
    expect(ownsConversation({ userId: 1 } as any, 2)).toBe(false);
    expect(ownsConversation(null, 1)).toBe(false);
    expect(ownsConversation(undefined, 1)).toBe(false);
  });

  it("validateMessageInput enforces shape and limits", () => {
    expect(validateMessageInput({ content: "hi" }).ok).toBe(true);
    expect(validateMessageInput({ content: "" }).ok).toBe(false);
    expect(validateMessageInput({}).ok).toBe(false);
    expect(validateMessageInput({ content: "x".repeat(4001) }).ok).toBe(false);
    expect(validateMessageInput({ content: "hi", language: "xx" }).ok).toBe(
      false
    );
    expect(
      validateMessageInput({ content: "hi", language: "ur" }).ok
    ).toBe(true);
  });

  it("validateMessageInput accepts a cvId and idempotency key (Task 05)", () => {
    const v = validateMessageInput({
      content: "hi",
      cvId: 3,
      idempotencyKey: "550e8400-e29b-41d4-a716-446655440000",
    });
    expect(v.ok).toBe(true);
    expect(v.value?.cvId).toBe(3);
    expect(v.value?.idempotencyKey).toBe(
      "550e8400-e29b-41d4-a716-446655440000"
    );
    expect(validateMessageInput({ content: "hi", cvId: 0 }).ok).toBe(false);
    expect(validateMessageInput({ content: "hi", cvId: -1 }).ok).toBe(false);
    expect(validateMessageInput({ content: "hi", cvId: "3" }).ok).toBe(
      false
    );
    expect(
      validateMessageInput({ content: "hi", idempotencyKey: "" }).ok
    ).toBe(false);
    expect(
      validateMessageInput({ content: "hi", idempotencyKey: "x".repeat(129) })
        .ok
    ).toBe(false);
  });

  it("idempotencyKeyFromHeader reads the conventional header", () => {
    expect(
      idempotencyKeyFromHeader({
        headers: { "idempotency-key": "abc-123" },
      } as any)
    ).toBe("abc-123");
    expect(idempotencyKeyFromHeader({ headers: {} } as any)).toBeNull();
    expect(
      idempotencyKeyFromHeader({ headers: { "idempotency-key": "" } } as any)
    ).toBeNull();
  });

  it("validateConversationInput defaults the title", () => {
    expect(validateConversationInput({}).value?.title).toBe("New chat");
    expect(validateConversationInput({ title: "x".repeat(201) }).ok).toBe(false);
  });

  it("unconfiguredBody is honest and actionable", () => {
    const b = unconfiguredBody();
    expect(b.error).toContain("not configured");
    expect(b.hint).toContain("GEMINI_API_KEY");
  });
});
