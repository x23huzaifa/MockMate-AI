/**
 * Gemini Live connection tests with a fake `connect` (no network).
 * The real connection to Google is laptop-only (pilot passed 2026-11-22).
 */
import { describe, expect, it, vi } from "vitest";
import { Modality } from "@google/genai";
import {
  DEFAULT_GEMINI_LIVE_MODEL,
  FALLBACK_GEMINI_LIVE_MODEL,
  LIVE_VOICE,
  closeText,
  liveConfig,
  liveModelChain,
  openLiveSession,
  type LiveCallbacks,
  liveVadMode,
  type LiveConnect,
} from "./geminiLive";
import { LIVE_END_TOOL } from "../lib/liveInterview";

const fake = () => ({
  sendRealtimeInput: vi.fn(),
  sendClientContent: vi.fn(),
  sendToolResponse: vi.fn(),
  close: vi.fn(),
});

describe("live model + config", () => {
  it("defaults to gemini-3.8-live with gemini-3.1-flash-live-preview as fallback", () => {
    expect(liveModelChain({})).toEqual([DEFAULT_GEMINI_LIVE_MODEL, FALLBACK_GEMINI_LIVE_MODEL]);
    expect(liveModelChain({ GEMINI_LIVE_MODEL: " gemini-2.5-flash-native-audio-latest " })).toEqual([
      "gemini-2.5-flash-native-audio-latest",
      FALLBACK_GEMINI_LIVE_MODEL,
    ]);
    expect(liveModelChain({ GEMINI_LIVE_MODEL: FALLBACK_GEMINI_LIVE_MODEL })).toEqual([FALLBACK_GEMINI_LIVE_MODEL]);
  });

  it("audio out, both transcriptions, female voice, end tool, resumption", () => {
    const c = liveConfig("sys");
    expect(c.responseModalities).toEqual([Modality.AUDIO]);
    expect(c.inputAudioTranscription).toEqual({});
    expect(c.outputAudioTranscription).toEqual({});
    expect(c.speechConfig?.voiceConfig?.prebuiltVoiceConfig?.voiceName).toBe(LIVE_VOICE);
    expect(JSON.stringify(c.tools)).toContain(LIVE_END_TOOL);
    expect(c.sessionResumption).toEqual({});
    expect(liveConfig("sys", "h-9").sessionResumption).toEqual({ handle: "h-9" });
  });

  it("manual turn-taking by default (3.8 Live ignores streamed audio under automatic VAD); LIVE_VAD=auto restores it", () => {
    expect(liveVadMode({})).toBe("manual");
    expect(liveVadMode({ LIVE_VAD: " AUTO " })).toBe("auto");
    expect(liveConfig("sys", undefined, "manual").realtimeInputConfig).toEqual({
      automaticActivityDetection: { disabled: true },
    });
    expect(liveConfig("sys", undefined, "auto").realtimeInputConfig).toBeUndefined();
    // Never two response modalities (native audio accepts one).
    expect(liveConfig("sys").responseModalities).toHaveLength(1);
  });
});

describe("openLiveSession", () => {
  it("resolves only after Google sends setupComplete, then forwards messages", async () => {
    const s = fake();
    let cb!: LiveCallbacks;
    const connect: LiveConnect = async (p) => {
      cb = p.callbacks;
      setTimeout(() => cb.onmessage({ setupComplete: {} } as never), 5);
      return s;
    };
    const onMessage = vi.fn();
    const r = await openLiveSession({ systemInstruction: "x", onMessage, onClose: vi.fn(), connect, models: ["m1"] });
    expect(r).toEqual({ session: s, model: "m1" });
    cb.onmessage({ serverContent: { turnComplete: true } } as never);
    expect(onMessage).toHaveBeenCalledTimes(1);
  });

  it("tries the fallback model when the first one is not found", async () => {
    const tried: string[] = [];
    const connect: LiveConnect = async (p) => {
      tried.push(p.model);
      const s = fake();
      setTimeout(() => {
        if (p.model === "m1") p.callbacks.onclose({ reason: "models/m1 is not found for API version v1beta" });
        else p.callbacks.onmessage({ setupComplete: {} } as never);
      }, 5);
      return s;
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await openLiveSession({ systemInstruction: "x", onMessage: vi.fn(), onClose: vi.fn(), connect, models: ["m1", "m2"] });
    warn.mockRestore();
    expect(tried).toEqual(["m1", "m2"]);
    expect(r.model).toBe("m2");
  });

  it("does not retry a bad key; times out a silent setup", async () => {
    const bad: LiveConnect = async (p) => {
      setTimeout(() => p.callbacks.onclose({ reason: "API key not valid" }), 5);
      return fake();
    };
    await expect(
      openLiveSession({ systemInstruction: "x", onMessage: vi.fn(), onClose: vi.fn(), connect: bad, models: ["m1", "m2"] })
    ).rejects.toThrow("API key not valid");
    const silent = fake();
    await expect(
      openLiveSession({
        systemInstruction: "x",
        onMessage: vi.fn(),
        onClose: vi.fn(),
        connect: async () => silent,
        models: ["m1"],
        setupTimeoutMs: 20,
      })
    ).rejects.toThrow("timed out");
    expect(silent.close).toHaveBeenCalled();
  });
});

describe("closeText (why Google hung up, for the [live-api] log)", () => {
  it("shows the close code and reason", () => {
    expect(closeText({ code: 1011, reason: "Internal error" }, "x")).toBe("code 1011: Internal error");
    expect(closeText({ code: 1000, reason: "" }, "x")).toBe("code 1000");
    expect(closeText({}, "Live connection closed.")).toBe("Live connection closed.");
  });
});
