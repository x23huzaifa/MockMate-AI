/**
 * Tests for the shared api() helper (Task 05, M-B18).
 *
 * Pure + stubbed fetch only — no network, no DOM. `fetch` is stubbed
 * with vi.stubGlobal; each test captures the init it was called with.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  API_TIMEOUT_MS,
  api,
  apiErrorCode,
  apiErrorMessage,
  onUnauthorized,
} from "./api";

type CapturedInit = RequestInit & { signal?: AbortSignal };

function okResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  };
}

function errResponse(status: number, body: unknown) {
  return {
    ok: false,
    status,
    json: async () => body,
  };
}

function stubFetch(response: unknown) {
  const calls: Array<{ path: string; init?: CapturedInit }> = [];
  const fn = vi.fn(async (path: string, init?: CapturedInit) => {
    calls.push({ path, init });
    return response;
  });
  vi.stubGlobal("fetch", fn);
  return { fn, calls };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("api", () => {
  it("sends credentials include + JSON Content-Type by default", async () => {
    const { calls } = stubFetch(okResponse({ ok: true }));
    await api<{ ok: boolean }>("/api/v1/health");
    expect(calls).toHaveLength(1);
    expect(calls[0].init?.credentials).toBe("include");
    expect((calls[0].init?.headers as Record<string, string>)["Content-Type"]).toBe(
      "application/json"
    );
  });

  it("does not let init override credentials or drop Content-Type", async () => {
    const { calls } = stubFetch(okResponse({ ok: true }));
    await api<{ ok: boolean }>("/api/v1/health", {
      // Deliberately trying to override the default — the helper must win.
      credentials: "omit",
      headers: { "X-Custom": "1" },
    });
    expect(calls[0].init?.credentials).toBe("include");
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers["Content-Type"]).toBe("application/json");
    expect(headers["X-Custom"]).toBe("1");
  });

  it("omits Content-Type for FormData bodies", async () => {
    const { calls } = stubFetch(okResponse({ cv: { id: 1 } }));
    const form = new FormData();
    form.append("cv", new Blob(["x"]), "resume.pdf");
    await api("/api/v1/cvs", { method: "POST", body: form });
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers["Content-Type"]).toBeUndefined();
  });

  it("carries an AbortSignal (timeout) on every request", async () => {
    const { calls } = stubFetch(okResponse({ ok: true }));
    await api("/api/v1/health");
    expect(calls[0].init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("uses 30 s by default and a caller's longer timeout when given (fix 2026-11-29)", async () => {
    stubFetch(okResponse({ ok: true }));
    const spy = vi.spyOn(AbortSignal, "timeout");
    try {
      await api("/api/v1/health");
      expect(spy).toHaveBeenLastCalledWith(API_TIMEOUT_MS);
      stubFetch(okResponse({ ok: true }));
      await api("/api/v1/live-interview/sessions/1/finish", { method: "POST" }, { timeoutMs: 60_000 });
      expect(spy).toHaveBeenLastCalledWith(60_000);
    } finally {
      spy.mockRestore();
    }
  });

  it("combines a caller signal with the timeout (caller abort wins)", async () => {
    const { calls } = stubFetch(okResponse({ ok: true }));
    const controller = new AbortController();
    await api("/api/v1/health", { signal: controller.signal });
    const combined = calls[0].init?.signal;
    expect(combined).toBeInstanceOf(AbortSignal);
    expect(combined).not.toBe(controller.signal);
    controller.abort();
    expect(combined?.aborted).toBe(true);
  });

  it("surfaces the server error message, code and status", async () => {
    stubFetch(errResponse(403, { error: "Email not verified.", code: "EMAIL_NOT_VERIFIED" }));
    const caught = (await api("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({}),
    }).catch((e) => e)) as Error & { status?: number };
    expect(caught).toBeInstanceOf(Error);
    expect(caught.message).toBe("Email not verified.");
    expect(apiErrorCode(caught)).toBe("EMAIL_NOT_VERIFIED");
    expect(caught.status).toBe(403);
  });

  it("falls back to a generic message when the body has no error", async () => {
    stubFetch(errResponse(500, { unexpected: true }));
    const caught = await api("/api/v1/health").catch((e) => e);
    expect((caught as Error).message).toBe("Request failed (HTTP 500).");
    expect(apiErrorCode(caught)).toBeNull();
  });

  it("notifies unauthorized listeners on 401", async () => {
    stubFetch(errResponse(401, { error: "Session expired." }));
    const seen: string[] = [];
    const off = onUnauthorized(() => seen.push("expired"));
    await api("/api/v1/auth/me").catch(() => undefined);
    expect(seen).toEqual(["expired"]);
    off();
    await api("/api/v1/auth/me").catch(() => undefined);
    expect(seen).toEqual(["expired"]);
  });
});

describe("apiErrorCode", () => {
  it("reads .code, null otherwise", () => {
    expect(apiErrorCode({ code: "X" })).toBe("X");
    expect(apiErrorCode(new Error("plain"))).toBeNull();
    expect(apiErrorCode(null)).toBeNull();
    expect(apiErrorCode({ code: 42 })).toBeNull();
  });
});

describe("apiErrorMessage", () => {
  it("prefers the server error, else a generic message", () => {
    expect(apiErrorMessage({ error: "Nope." }, 400)).toBe("Nope.");
    expect(apiErrorMessage(null, 503)).toBe("Request failed (HTTP 503).");
    expect(apiErrorMessage({ error: 7 }, 400)).toBe(
      "Request failed (HTTP 400)."
    );
  });
});
