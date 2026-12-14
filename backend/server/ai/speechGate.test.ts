/** Speech gate (manual turn-taking for gemini-3.8-live) tests. */
import { describe, expect, it } from "vitest";
import { END_SILENCE_MS, MAX_UTTERANCE_MS, MIN_THRESHOLD, PREROLL_CHUNKS, SpeechGate, pcm16Rms } from "./speechGate";

/** 100 ms of 16 kHz PCM16 at a given amplitude (0..1), a 300 Hz tone. */
function chunk(amp: number): Buffer {
  const b = Buffer.alloc(1600 * 2);
  for (let i = 0; i < 1600; i++) b.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 300 * i) / 16000) * amp * 32767), i * 2);
  return b;
}
const quiet = () => chunk(0.002);
const voice = () => chunk(0.2);

describe("pcm16Rms", () => {
  it("silence 0, a tone ~amp/√2", () => {
    expect(pcm16Rms(Buffer.alloc(3200))).toBe(0);
    expect(pcm16Rms(chunk(0.2))).toBeGreaterThan(0.13);
    expect(pcm16Rms(chunk(0.2))).toBeLessThan(0.15);
    expect(pcm16Rms(Buffer.alloc(0))).toBe(0);
  });
});

describe("SpeechGate", () => {
  it("room noise alone never starts a turn", () => {
    const g = new SpeechGate();
    for (let i = 0; i < 50; i++) expect(g.push(quiet())).toEqual([]);
    expect(g.speaking).toBe(false);
    expect(g.threshold()).toBeGreaterThanOrEqual(MIN_THRESHOLD);
  });

  it("speech → start with pre-roll, audio while talking, end after the silence window", () => {
    const g = new SpeechGate();
    for (let i = 0; i < 10; i++) g.push(quiet());
    expect(g.push(voice())).toEqual([]); // one loud chunk is not enough (a click)
    const ev = g.push(voice());
    expect(ev[0].type).toBe("start");
    if (ev[0].type === "start") expect(ev[0].preroll.length).toBe(PREROLL_CHUNKS + 2);
    expect(g.speaking).toBe(true);
    for (let i = 0; i < 10; i++) expect(g.push(voice())[0].type).toBe("audio");
    // A short pause inside the answer does not end it.
    for (let i = 0; i < 5; i++) expect(g.push(quiet()).map((e) => e.type)).toEqual(["audio"]);
    expect(g.push(voice()).map((e) => e.type)).toEqual(["audio"]);
    const quietChunks = Math.ceil(END_SILENCE_MS / 100);
    const out = [];
    for (let i = 0; i < quietChunks; i++) out.push(...g.push(quiet()));
    const end = out.find((e) => e.type === "end");
    expect(end).toBeDefined();
    if (end?.type === "end") {
      expect(end.reason).toBe("silence");
      expect(end.durationMs).toBeGreaterThan(1500);
    }
    expect(g.speaking).toBe(false);
  });

  it("a very long answer is closed at MAX_UTTERANCE_MS", () => {
    const g = new SpeechGate();
    g.push(voice());
    g.push(voice());
    let end = null;
    for (let i = 0; i < MAX_UTTERANCE_MS / 100 + 5 && !end; i++) end = g.push(voice()).find((e) => e.type === "end") ?? null;
    expect(end).toMatchObject({ type: "end", reason: "max" });
  });

  it("while Sara speaks, her echo (medium level) is ignored but clear speech barges in", () => {
    const g = new SpeechGate();
    for (let i = 0; i < 10; i++) g.push(quiet());
    g.saraSpeaking = true;
    const echo = () => chunk(0.035); // rms ~0.025: above the normal threshold, below the raised one
    for (let i = 0; i < 10; i++) expect(g.push(echo())).toEqual([]);
    g.push(voice());
    expect(g.push(voice())[0].type).toBe("start");
  });

  it("flush closes an open answer once", () => {
    const g = new SpeechGate();
    expect(g.flush()).toBeNull();
    g.push(voice());
    g.push(voice());
    expect(g.flush()).toMatchObject({ type: "end", reason: "flush" });
    expect(g.flush()).toBeNull();
  });
});
