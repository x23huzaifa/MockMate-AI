/**
 * "AI writing help" speed (fix 2026-11-29). A fake Gemini client that is
 * slow or never answers proves the time limits: ~8 s per model, 12 s in
 * total (before: 30 s per model × 3 models ≈ 90 s), thinking off on
 * flash models, and a plain tidy-up of his own points as the fallback.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ASSIST_PER_MODEL_MS, ASSIST_TOTAL_MS, GeminiQuestionProvider } from "./geminiProvider.js";
import { tidyBullets } from "../routes/cvBuilder.js";

type Call = { model: string; config: Record<string, unknown> };

function fakeClient(answerAfterMs: (model: string) => number | null) {
  const calls: Call[] = [];
  const client = {
    models: {
      generateContent: vi.fn((req: { model: string; config: Record<string, unknown> }) => {
        calls.push({ model: req.model, config: req.config });
        const ms = answerAfterMs(req.model);
        return new Promise((resolve) => {
          if (ms === null) return; // never answers
          setTimeout(() => resolve({ text: JSON.stringify({ heading: "Projects", lines: ["Built MockMate AI."] }) }), ms);
        });
      }),
    },
  };
  return { client, calls };
}

describe("CV Builder writing help — time limits", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("limits are 8 s per model and 12 s in total", () => {
    expect(ASSIST_PER_MODEL_MS).toBe(8_000);
    expect(ASSIST_TOTAL_MS).toBe(12_000);
  });

  it("a model that never answers gives up after 12 s total (was ~90 s)", async () => {
    const { client, calls } = fakeClient(() => null);
    const p = new GeminiQuestionProvider({ apiKey: "test", model: "gemini-flash-latest", client: client as never });
    const started = Date.now();
    let tookMs = -1;
    const done = p
      .buildCVSection({ section: "projects", userBullets: ["built mockmate"] })
      .catch((e: Error) => e)
      .then((e) => {
        tookMs = Date.now() - started; // the moment it gave up
        return e;
      });
    await vi.advanceTimersByTimeAsync(20_000);
    const err = await done;
    expect(err).toBeInstanceOf(Error);
    expect(tookMs).toBeLessThanOrEqual(ASSIST_TOTAL_MS + 50);
    // First model got 8 s, the second only the 4 s left, the third none.
    expect(calls.length).toBe(2);
  });

  it("a fast answer is used, with thinking off on flash and a short answer cap", async () => {
    const { client, calls } = fakeClient(() => 1_500);
    const p = new GeminiQuestionProvider({ apiKey: "test", model: "gemini-flash-latest", client: client as never });
    const done = p.buildCVSection({ section: "projects", userBullets: ["built mockmate"] });
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(done).resolves.toEqual({ heading: "Projects", lines: ["Built MockMate AI."] });
    expect(calls[0].config.thinkingConfig).toEqual({ thinkingBudget: 0 });
    expect(calls[0].config.maxOutputTokens).toBe(600);
  });

  it("non-flash models are not sent thinkingBudget 0 (they reject it)", async () => {
    const { client, calls } = fakeClient(() => 100);
    const p = new GeminiQuestionProvider({ apiKey: "test", model: "gemini-2.5-pro", client: client as never });
    const done = p.buildCVSection({ section: "summary", userBullets: ["cs student"] });
    await vi.advanceTimersByTimeAsync(500);
    await done;
    expect(calls[0].config.thinkingConfig).toBeUndefined();
  });
});

describe("tidyBullets — the no-AI fallback adds nothing", () => {
  it("only tidies his own words", () => {
    expect(tidyBullets("projects", ["  - built mockmate ai  with react", "made a job matching site."])).toEqual({
      heading: "Projects",
      lines: ["Built mockmate ai with react.", "Made a job matching site."],
      source: "template",
    });
  });
});
