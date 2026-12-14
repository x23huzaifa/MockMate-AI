/**
 * Live interview AI calls via Google Gemini (free tier, server-side key).
 *
 * - streamInterviewerReply: generateContentStream — tokens are forwarded
 *   to the caller as they arrive, so the browser shows (and speaks) the
 *   interviewer's reply live.
 * - analyzeSkillGap: one non-streaming JSON call at the end.
 *
 * This is the TEXT FALLBACK (standard Gemini text model + browser speech),
 * used when the live voice call (server/ai/geminiLive.ts) cannot connect.
 * Speed fix 2026-11-22: thinking is set to MINIMAL — an interviewer's
 * spoken reply needs no long reasoning, and the default thinking was most
 * of the "thinking…" wait.
 *
 * Privacy: prompts contain the CV matrix and the transcript; never logged.
 */
import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import type { ChatContent } from "../lib/liveInterview.js";
import { DEFAULT_GEMINI_MODEL, resolveAiConfig } from "./config.js";
import { AIConfigError, AIResponseError, mapGeminiError } from "./errors.js";
import { modelChain, withModelFallback } from "./modelFallback.js";

export interface GeminiStreamClientLike {
  models: {
    generateContentStream(params: {
      model: string;
      contents: ChatContent[];
      config?: {
        systemInstruction?: string;
        thinkingConfig?: { thinkingLevel: ThinkingLevel };
      };
    }): Promise<AsyncIterable<{ text?: string }>>;
    generateContent(params: {
      model: string;
      contents: string;
      config?: { responseMimeType?: string; systemInstruction?: string };
    }): Promise<{ text?: string }>;
  };
}

/**
 * Max wait for the FIRST token; later gaps get the same budget. A model
 * that stays silent this long is treated as busy and the next one is tried
 * (12 s since 2026-11-22: with minimal thinking a healthy model answers in
 * a few seconds, so a long wait only means it is busy).
 */
export const LIVE_TOKEN_TIMEOUT_MS = 12_000;

function clientFor(injected?: GeminiStreamClientLike): {
  client: GeminiStreamClientLike;
  model: string;
} {
  const { apiKey, model } = resolveAiConfig();
  if (!injected && !apiKey) {
    throw new AIConfigError("Gemini is not configured. Set GEMINI_API_KEY.");
  }
  const client =
    injected ??
    (new GoogleGenAI({ apiKey: apiKey as string }) as unknown as GeminiStreamClientLike);
  return { client, model: model || DEFAULT_GEMINI_MODEL };
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new AIResponseError(`${what} timed out.`)), ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/** Fast-reply setting for the interviewer's text replies. */
export const MINIMAL_THINKING = { thinkingLevel: ThinkingLevel.MINIMAL };

/**
 * True when Google rejected the thinking setting itself (a model that
 * does not support it). The same model is then asked again without it.
 */
export function isThinkingConfigError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return msg.includes("thinking");
}

/**
 * Stream one interviewer reply. Calls onDelta for every text chunk and
 * resolves with the full text. Throws mapped AI errors.
 */
export async function streamInterviewerReply(
  contents: ChatContent[],
  systemInstruction: string,
  onDelta: (text: string) => void,
  opts: {
    client?: GeminiStreamClientLike;
    tokenTimeoutMs?: number;
    isAborted?: () => boolean;
  } = {}
): Promise<string> {
  const { client, model } = clientFor(opts.client);
  const timeout = opts.tokenTimeoutMs ?? LIVE_TOKEN_TIMEOUT_MS;
  let full = "";
  try {
    // Fix 2026-11-22: a busy model (503) or a model that never sends its
    // first token is retried on the next free model — but only while
    // nothing has been sent yet, so the candidate never hears half a
    // reply twice.
    await withModelFallback(
      modelChain(model),
      async (m) => {
        const open = (thinking: boolean) =>
          withTimeout(
            client.models.generateContentStream({
              model: m,
              contents,
              config: thinking
                ? { systemInstruction, thinkingConfig: MINIMAL_THINKING }
                : { systemInstruction },
            }),
            timeout,
            "Gemini"
          );
        let stream: AsyncIterable<{ text?: string }>;
        try {
          stream = await open(true);
        } catch (err) {
          if (!isThinkingConfigError(err)) throw err;
          stream = await open(false);
        }
        const it = stream[Symbol.asyncIterator]();
        for (;;) {
          if (opts.isAborted?.()) break;
          const next = await withTimeout(it.next(), timeout, "Gemini");
          if (next.done) break;
          const t = next.value?.text ?? "";
          if (t) {
            full += t;
            onDelta(t);
          }
        }
      },
      () => full.length === 0 && !opts.isAborted?.()
    );
  } catch (err) {
    throw mapGeminiError(err);
  }
  if (!full.trim() && !opts.isAborted?.()) {
    throw new AIResponseError("Gemini returned an empty reply.");
  }
  return full;
}

/**
 * One JSON call for the end-of-interview analysis. Returns raw text.
 *
 * Fix 2026-11-29 ("signal timed out" on the laptop): `timeoutMs` is per
 * model, and withModelFallback may try several models, so the old
 * 30 s-per-model default could add up to 60–90 s while the browser gives
 * up after 30 s. `totalTimeoutMs` is ONE deadline across the whole model
 * chain, so the caller's template fallback always answers in time.
 */
export async function analyzeSkillGapRaw(
  prompt: string,
  opts: { client?: GeminiStreamClientLike; timeoutMs?: number; totalTimeoutMs?: number } = {}
): Promise<string> {
  const { client, model } = clientFor(opts.client);
  try {
    const chain = withModelFallback(modelChain(model), (m) =>
      withTimeout(
        client.models.generateContent({
          model: m,
          contents: prompt,
          config: { responseMimeType: "application/json" },
        }),
        opts.timeoutMs ?? 30_000,
        "Gemini"
      )
    );
    const res = opts.totalTimeoutMs
      ? await withTimeout(chain, opts.totalTimeoutMs, "Gemini analysis")
      : await chain;
    return res.text ?? "";
  } catch (err) {
    throw mapGeminiError(err);
  }
}
