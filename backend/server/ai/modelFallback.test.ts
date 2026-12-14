/**
 * Tests for automatic Gemini model fallback (server/ai/modelFallback.ts)
 * and its use in the live interview provider. Mocked client — no network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FALLBACK_GEMINI_MODELS,
  isRetryableModelError,
  modelChain,
  withModelFallback,
} from "./modelFallback.js";
import { DEFAULT_GEMINI_MODEL } from "./config.js";
import {
  MINIMAL_THINKING,
  analyzeSkillGapRaw,
  isThinkingConfigError,
  streamInterviewerReply,
} from "./liveInterviewProvider.js";
import { AIConfigError, AIQuotaExceededError, AIResponseError } from "./errors.js";

function apiError(status: number, message: string): Error {
  return Object.assign(new Error(message), { status });
}

const BUSY = () =>
  apiError(503, '{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}');

async function* chunks(...parts: string[]): AsyncGenerator<{ text: string }> {
  for (const p of parts) yield { text: p };
}

let warn: ReturnType<typeof vi.spyOn>;
let err: ReturnType<typeof vi.spyOn>;
const savedEnv = { ...process.env };

beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  err = vi.spyOn(console, "error").mockImplementation(() => {});
  process.env.GEMINI_API_KEY = "test-key";
  process.env.GEMINI_MODEL = "gemini-3.8-flash";
});

afterEach(() => {
  warn.mockRestore();
  err.mockRestore();
  process.env = { ...savedEnv };
});

describe("modelChain", () => {
  it("puts the configured model first, then the fallbacks, no duplicates", () => {
    expect(modelChain("gemini-3.8-flash")).toEqual(["gemini-3.8-flash", ...FALLBACK_GEMINI_MODELS]);
    expect(modelChain("gemini-flash-latest")).toEqual(["gemini-flash-latest", "gemini-3.1-flash-lite"]);
  });
  it("uses the default model when none is configured", () => {
    expect(modelChain("")[0]).toBe(DEFAULT_GEMINI_MODEL);
    expect(modelChain(undefined)[0]).toBe(DEFAULT_GEMINI_MODEL);
  });
});

describe("isRetryableModelError", () => {
  it("retries busy, missing and timed-out models", () => {
    expect(isRetryableModelError(BUSY())).toBe(true);
    expect(isRetryableModelError(apiError(404, "models/x is not found"))).toBe(true);
    expect(isRetryableModelError(new AIResponseError("Gemini timed out."))).toBe(true);
    expect(isRetryableModelError(new Error("The model is overloaded."))).toBe(true);
  });
  it("never retries a bad key or a used-up quota", () => {
    expect(isRetryableModelError(apiError(401, "API key not valid"))).toBe(false);
    expect(isRetryableModelError(apiError(403, "PERMISSION_DENIED"))).toBe(false);
    expect(isRetryableModelError(apiError(429, "RESOURCE_EXHAUSTED"))).toBe(false);
    expect(isRetryableModelError(new Error("boom"))).toBe(false);
  });
});

describe("withModelFallback", () => {
  it("returns the first model that works", async () => {
    const tried: string[] = [];
    const out = await withModelFallback(["a", "b", "c"], async (m) => {
      tried.push(m);
      if (m === "a") throw BUSY();
      return `ok:${m}`;
    });
    expect(out).toBe("ok:b");
    expect(tried).toEqual(["a", "b"]);
  });
  it("stops at once on a non-retryable error", async () => {
    const tried: string[] = [];
    await expect(
      withModelFallback(["a", "b"], async (m) => {
        tried.push(m);
        throw apiError(401, "API key not valid");
      })
    ).rejects.toThrow("API key not valid");
    expect(tried).toEqual(["a"]);
  });
  it("throws the last error when every model is busy", async () => {
    await expect(withModelFallback(["a", "b"], async () => Promise.reject(BUSY()))).rejects.toThrow(
      "high demand"
    );
  });
});

const MSG = [{ role: "user" as const, parts: [{ text: "p" }] }];

describe("streamInterviewerReply with fallback", () => {
  it("asks for minimal thinking and sends real chat turns", async () => {
    const seen: Array<{ contents: unknown; config?: { thinkingConfig?: unknown } }> = [];
    const client = {
      models: {
        generateContentStream: vi.fn(async (p: { model: string; contents: unknown; config?: { thinkingConfig?: unknown } }) => {
          seen.push(p);
          return chunks("Hi.");
        }),
        generateContent: vi.fn(),
      },
    };
    await streamInterviewerReply(MSG, "s", () => {}, { client });
    expect(seen[0].contents).toEqual(MSG);
    expect(seen[0].config?.thinkingConfig).toEqual(MINIMAL_THINKING);
  });

  it("asks the same model again without thinking if it rejects the setting", async () => {
    const calls: Array<{ model: string; thinking: boolean }> = [];
    const client = {
      models: {
        generateContentStream: vi.fn(async (p: { model: string; config?: { thinkingConfig?: unknown } }) => {
          calls.push({ model: p.model, thinking: !!p.config?.thinkingConfig });
          if (p.config?.thinkingConfig) throw apiError(400, "thinking_level is not supported by this model");
          return chunks("Hi.");
        }),
        generateContent: vi.fn(),
      },
    };
    expect(await streamInterviewerReply(MSG, "s", () => {}, { client })).toBe("Hi.");
    expect(calls).toEqual([
      { model: "gemini-3.8-flash", thinking: true },
      { model: "gemini-3.8-flash", thinking: false },
    ]);
    expect(isThinkingConfigError(new Error("Gemini timed out."))).toBe(false);
  });

  it("moves to the next model when the configured one answers 503", async () => {
    const models: string[] = [];
    const client = {
      models: {
        generateContentStream: vi.fn(async (p: { model: string }) => {
          models.push(p.model);
          if (p.model === "gemini-3.8-flash") throw BUSY();
          return chunks("Hello ", "Huzaifa.");
        }),
        generateContent: vi.fn(),
      },
    };
    const deltas: string[] = [];
    const full = await streamInterviewerReply(MSG, "system", (t) => deltas.push(t), { client });
    expect(full).toBe("Hello Huzaifa.");
    expect(deltas).toEqual(["Hello ", "Huzaifa."]);
    expect(models).toEqual(["gemini-3.8-flash", "gemini-flash-latest"]);
  });

  it("moves on when a model never sends its first token", async () => {
    const models: string[] = [];
    const client = {
      models: {
        generateContentStream: vi.fn(async (p: { model: string }) => {
          models.push(p.model);
          if (p.model === "gemini-3.8-flash") return new Promise<never>(() => {});
          return chunks("Hi.");
        }),
        generateContent: vi.fn(),
      },
    };
    const full = await streamInterviewerReply(MSG, "s", () => {}, { client, tokenTimeoutMs: 30 });
    expect(full).toBe("Hi.");
    expect(models).toEqual(["gemini-3.8-flash", "gemini-flash-latest"]);
  });

  it("does NOT switch model after part of the reply was already sent", async () => {
    const client = {
      models: {
        generateContentStream: vi.fn(async () => {
          return (async function* () {
            yield { text: "Hello " };
            throw BUSY();
          })();
        }),
        generateContent: vi.fn(),
      },
    };
    const deltas: string[] = [];
    await expect(
      streamInterviewerReply(MSG, "s", (t) => deltas.push(t), { client })
    ).rejects.toBeInstanceOf(AIResponseError);
    expect(deltas).toEqual(["Hello "]);
    expect(client.models.generateContentStream).toHaveBeenCalledTimes(1);
  });

  it("shows a plain 'busy' reason when every model is busy", async () => {
    const client = {
      models: {
        generateContentStream: vi.fn(async () => Promise.reject(BUSY())),
        generateContent: vi.fn(),
      },
    };
    await expect(streamInterviewerReply(MSG, "s", () => {}, { client })).rejects.toThrow(
      "Gemini is busy right now (high demand)."
    );
    expect(client.models.generateContentStream).toHaveBeenCalledTimes(3);
  });

  it("does not try other models for a bad key or used-up quota", async () => {
    const bad = {
      models: {
        generateContentStream: vi.fn(async () => Promise.reject(apiError(401, "API key not valid"))),
        generateContent: vi.fn(),
      },
    };
    await expect(streamInterviewerReply(MSG, "s", () => {}, { client: bad })).rejects.toBeInstanceOf(
      AIConfigError
    );
    expect(bad.models.generateContentStream).toHaveBeenCalledTimes(1);
    const quota = {
      models: {
        generateContentStream: vi.fn(async () => Promise.reject(apiError(429, "RESOURCE_EXHAUSTED"))),
        generateContent: vi.fn(),
      },
    };
    await expect(streamInterviewerReply(MSG, "s", () => {}, { client: quota })).rejects.toBeInstanceOf(
      AIQuotaExceededError
    );
    expect(quota.models.generateContentStream).toHaveBeenCalledTimes(1);
  });
});

describe("analyzeSkillGapRaw with fallback", () => {
  it("retries the end-of-interview analysis on the next model", async () => {
    const models: string[] = [];
    const client = {
      models: {
        generateContentStream: vi.fn(),
        generateContent: vi.fn(async (p: { model: string }) => {
          models.push(p.model);
          if (p.model === "gemini-3.8-flash") throw BUSY();
          return { text: '{"targetRole":"Web Developer"}' };
        }),
      },
    };
    expect(await analyzeSkillGapRaw("p", { client })).toContain("Web Developer");
    expect(models).toEqual(["gemini-3.8-flash", "gemini-flash-latest"]);
  });
  it("one overall deadline across the whole model chain (laptop fix 2026-11-29)", async () => {
    const models: string[] = [];
    // Every model is slow: 30 ms each. Per-model timeout 25 ms would let the
    // chain run ~25 ms × N; the 40 ms overall deadline must stop it early.
    const client = {
      models: {
        generateContentStream: vi.fn(),
        generateContent: vi.fn((p: { model: string }) => {
          models.push(p.model);
          return new Promise<{ text: string }>(() => {
            /* never answers */
          });
        }),
      },
    };
    const t0 = Date.now();
    await expect(
      analyzeSkillGapRaw("p", { client, timeoutMs: 25, totalTimeoutMs: 40 })
    ).rejects.toThrow(/timed out/i);
    const took = Date.now() - t0;
    expect(took).toBeLessThan(400);
    expect(models.length).toBeGreaterThanOrEqual(1);
  });
  it("a fast answer inside the overall deadline is returned as before", async () => {
    const client = {
      models: {
        generateContentStream: vi.fn(),
        generateContent: vi.fn(async () => ({ text: '{"targetRole":"QA Engineer"}' })),
      },
    };
    expect(await analyzeSkillGapRaw("p", { client, timeoutMs: 1000, totalTimeoutMs: 2000 })).toContain("QA Engineer");
  });
});
