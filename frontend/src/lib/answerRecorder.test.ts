/**
 * Tests for the pure parts of client/src/lib/answerRecorder.ts.
 * Runs in Node (no browser): MediaRecorder is missing here, which is exactly
 * the "old browser" case — the recorder must quietly do nothing.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ANSWER_CLIP_MAX_BYTES,
  AnswerRecorder,
  clipUrl,
  isUploadableClip,
  isValidAnswerIndex,
  pickAnswerMimeType,
  uploadAnswerClip,
} from "./answerRecorder";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("pickAnswerMimeType", () => {
  it("prefers webm/opus (Chrome, Edge)", () => {
    expect(pickAnswerMimeType(() => true)).toBe("audio/webm;codecs=opus");
  });
  it("falls back to ogg (Firefox) and mp4 (Safari)", () => {
    expect(pickAnswerMimeType((t) => t.startsWith("audio/ogg"))).toBe("audio/ogg;codecs=opus");
    expect(pickAnswerMimeType((t) => t === "audio/mp4")).toBe("audio/mp4");
  });
  it("returns null when nothing is supported or the check is missing/broken", () => {
    expect(pickAnswerMimeType(() => false)).toBeNull();
    expect(pickAnswerMimeType(undefined)).toBeNull();
    expect(
      pickAnswerMimeType(() => {
        throw new Error("boom");
      })
    ).toBeNull();
  });
});

describe("small checks", () => {
  it("isUploadableClip", () => {
    expect(isUploadableClip(null)).toBe(false);
    expect(isUploadableClip({ size: 0 })).toBe(false);
    expect(isUploadableClip({ size: 10 })).toBe(true);
    expect(isUploadableClip({ size: ANSWER_CLIP_MAX_BYTES + 1 })).toBe(false);
  });
  it("isValidAnswerIndex", () => {
    expect(isValidAnswerIndex(0)).toBe(true);
    expect(isValidAnswerIndex(39)).toBe(true);
    expect(isValidAnswerIndex(40)).toBe(false);
    expect(isValidAnswerIndex(-1)).toBe(false);
    expect(isValidAnswerIndex(1.5)).toBe(false);
  });
  it("clipUrl", () => {
    expect(clipUrl(12, 3)).toBe("/api/v1/answer-audio/12/3");
  });
});

describe("AnswerRecorder without MediaRecorder", () => {
  it("start() returns false and stop() resolves null — never throws", async () => {
    const rec = new AnswerRecorder();
    expect(rec.start({} as MediaStream)).toBe(false);
    expect(rec.recording).toBe(false);
    await expect(rec.stop()).resolves.toBeNull();
  });
  it("start() with no stream returns false", () => {
    expect(new AnswerRecorder().start(null)).toBe(false);
  });
});

describe("AnswerRecorder with a stubbed MediaRecorder", () => {
  it("records chunks and returns one Blob with the picked type", async () => {
    class FakeRecorder {
      static isTypeSupported = (t: string) => t === "audio/ogg";
      state = "inactive";
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(_s: unknown, public opts: { mimeType: string }) {}
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob(["abc"], { type: "audio/ogg" }) });
        this.onstop?.();
      }
    }
    vi.stubGlobal("MediaRecorder", FakeRecorder);
    const rec = new AnswerRecorder();
    expect(rec.start({} as MediaStream)).toBe(true);
    expect(rec.recording).toBe(true);
    const blob = await rec.stop();
    expect(blob?.type).toBe("audio/ogg");
    expect(blob?.size).toBe(3);
    expect(rec.recording).toBe(false);
  });
});

describe("uploadAnswerClip", () => {
  it("sends a raw PUT with the clip's type and cookies; false on failure", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ index: 2 }), { status: 201 });
    });
    const blob = new Blob(["x"], { type: "audio/webm;codecs=opus" });
    expect(await uploadAnswerClip(9, 2, blob)).toBe(true);
    expect(calls[0].url).toBe("/api/v1/answer-audio/9/2");
    expect(calls[0].init.method).toBe("PUT");
    expect(calls[0].init.credentials).toBe("include");
    expect((calls[0].init.headers as Record<string, string>)["Content-Type"]).toBe("audio/webm;codecs=opus");

    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: "x" }), { status: 413 }));
    expect(await uploadAnswerClip(9, 2, blob)).toBe(false);
    expect(await uploadAnswerClip(9, 40, blob)).toBe(false); // bad index: no request
    expect(await uploadAnswerClip(9, 0, null)).toBe(false);
  });
});
