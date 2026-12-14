/**
 * Gemini Live API connection (real-time voice in, voice out).
 *
 * The browser never talks to Google: it streams microphone audio to OUR
 * server (server/routes/liveVoice.ts), and this module opens the Live
 * session with the server-side key. Proven on the laptop's free key
 * (pilot 2026-11-22: gemini-3.8-live, first voice in 1.9 s, understood a
 * Roman-Urdu greeting).
 *
 * Viva summary:
 * - Audio in: 16 kHz 16-bit mono PCM from the mic. Audio out: 24 kHz PCM.
 * - Both sides are also transcribed as text (inputAudioTranscription +
 *   outputAudioTranscription) so the interview is saved and the end
 *   screen (jobs, skill gap) works from the transcript.
 * - A Live connection lasts about 10 minutes. Session resumption gives a
 *   handle; when Google says "goAway" the server reconnects with it and
 *   the conversation carries on. Context compression keeps long calls
 *   inside the model's memory.
 * - If the configured model is busy or missing, the next one is tried.
 */
import {
  GoogleGenAI,
  Modality,
  type LiveConnectConfig,
  type LiveSendClientContentParameters,
  type LiveSendRealtimeInputParameters,
  type LiveSendToolResponseParameters,
  type LiveServerMessage,
} from "@google/genai";
import { resolveAiConfig } from "./config.js";
import { withModelFallback } from "./modelFallback.js";
import { LIVE_END_TOOL } from "../lib/liveInterview.js";
import { liveVadMode, type LiveVadMode } from "./speechGate.js";

export { liveVadMode, type LiveVadMode };

export const DEFAULT_GEMINI_LIVE_MODEL = "gemini-3.8-live";
export const FALLBACK_GEMINI_LIVE_MODEL = "gemini-3.1-flash-live-preview";
/** Prebuilt Gemini voice: soft, young female (user request, 2026-11-21). */
export const LIVE_VOICE = "Leda";
/** Max wait for Google to accept the session. */
export const LIVE_SETUP_TIMEOUT_MS = 15_000;

/** GEMINI_LIVE_MODEL (if set) first, then the fallback, no duplicates. */
export function liveModelChain(env: NodeJS.ProcessEnv = process.env): string[] {
  const first = (env.GEMINI_LIVE_MODEL ?? "").trim() || DEFAULT_GEMINI_LIVE_MODEL;
  return first === FALLBACK_GEMINI_LIVE_MODEL
    ? [first]
    : [first, FALLBACK_GEMINI_LIVE_MODEL];
}

/** Session settings. `resumeHandle` continues an earlier session. */
export function liveConfig(
  systemInstruction: string,
  resumeHandle?: string,
  vad: LiveVadMode = liveVadMode()
): LiveConnectConfig {
  return {
    // Native-audio Live models accept ONE response modality. Text of what
    // Sara says comes from outputAudioTranscription, not a "TEXT" modality.
    responseModalities: [Modality.AUDIO],
    ...(vad === "manual"
      ? { realtimeInputConfig: { automaticActivityDetection: { disabled: true } } }
      : {}),
    systemInstruction,
    // No Urdu language hint here ON PURPOSE (checked 2026-11-29 in
    // @google/genai 1.52): inputAudioTranscription.languageCodes throws
    // "languageCodes parameter is not supported in Gemini API" (Vertex
    // only), and speechConfig.languageCode only sets Sara's spoken voice.
    // Hindi-letter Urdu is fixed afterwards by shared/urduScript.ts.
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: LIVE_VOICE } } },
    sessionResumption: resumeHandle ? { handle: resumeHandle } : {},
    contextWindowCompression: { slidingWindow: {} },
    tools: [
      {
        functionDeclarations: [
          {
            name: LIVE_END_TOOL,
            description:
              "End the interview after you have said goodbye. The candidate then sees their results.",
          },
        ],
      },
    ],
  };
}

/** The parts of a Live session this app uses (lets tests use a fake). */
export interface LiveSessionLike {
  sendRealtimeInput(params: LiveSendRealtimeInputParameters): void;
  sendClientContent(params: LiveSendClientContentParameters): void;
  sendToolResponse(params: LiveSendToolResponseParameters): void;
  close(): void;
}

export interface LiveCallbacks {
  onmessage: (msg: LiveServerMessage) => void;
  onerror: (e: { message?: string }) => void;
  onclose: (e: { code?: number; reason?: string }) => void;
}

/** "code 1011: Internal error" — the close code tells why Google hung up. */
export function closeText(e: { code?: number; reason?: string } | undefined, fallback: string): string {
  const code = e?.code ? `code ${e.code}` : "";
  const reason = e?.reason?.trim() || (code ? "" : fallback);
  return [code, reason].filter(Boolean).join(": ");
}

export type LiveConnect = (params: {
  model: string;
  config: LiveConnectConfig;
  callbacks: LiveCallbacks;
}) => Promise<LiveSessionLike>;

function defaultConnect(): LiveConnect {
  const { apiKey } = resolveAiConfig();
  if (!apiKey) throw new Error("Gemini is not configured. Set GEMINI_API_KEY.");
  const ai = new GoogleGenAI({ apiKey });
  return (p) => ai.live.connect(p) as Promise<LiveSessionLike>;
}

export interface OpenLiveOptions {
  systemInstruction: string;
  resumeHandle?: string;
  onMessage: (msg: LiveServerMessage) => void;
  /** The session ended (Google closed it, or a socket error). */
  onClose: (reason: string) => void;
  connect?: LiveConnect;
  models?: string[];
  setupTimeoutMs?: number;
  vad?: LiveVadMode;
}

/** Open one model; resolves only after Google sends setupComplete. */
function openOne(model: string, o: OpenLiveOptions, connect: LiveConnect) {
  return new Promise<LiveSessionLike>((resolve, reject) => {
    let ready = false;
    let failed = false;
    let session: LiveSessionLike | null = null;
    const fail = (reason: string) => {
      if (ready || failed) return;
      failed = true;
      clearTimeout(timer);
      try {
        session?.close();
      } catch {
        /* already closed */
      }
      reject(new Error(reason));
    };
    const timer = setTimeout(
      () => fail("Live connection timed out."),
      o.setupTimeoutMs ?? LIVE_SETUP_TIMEOUT_MS
    );
    connect({
      model,
      config: liveConfig(o.systemInstruction, o.resumeHandle, o.vad ?? liveVadMode()),
      callbacks: {
        onmessage: (msg) => {
          if (ready) {
            o.onMessage(msg);
            return;
          }
          if (msg.setupComplete && session && !failed) {
            ready = true;
            clearTimeout(timer);
            resolve(session);
          }
        },
        onerror: (e) => {
          if (ready) o.onClose(e?.message || "Live connection error.");
          else fail(e?.message || "Live connection error.");
        },
        onclose: (e) => {
          if (ready) o.onClose(closeText(e, "Live connection closed."));
          else fail(closeText(e, "Live connection closed during setup."));
        },
      },
    }).then(
      (s) => {
        session = s;
        if (failed) s.close();
      },
      (err) => fail(err instanceof Error ? err.message : String(err))
    );
  });
}

/**
 * Open a Live session, trying each model in the chain while the error is
 * one another model can fix (busy / not found / timeout).
 */
export async function openLiveSession(
  o: OpenLiveOptions
): Promise<{ session: LiveSessionLike; model: string }> {
  const connect = o.connect ?? defaultConnect();
  const models = o.models ?? liveModelChain();
  let used = models[0];
  const session = await withModelFallback(
    models,
    (m) => {
      used = m;
      return openOne(m, o, connect);
    }
  );
  return { session, model: used };
}
