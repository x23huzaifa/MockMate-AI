import { describe, expect, it } from "vitest";
import { CHUNK_SAMPLES, Pcm16Chunker, downsample, floatToPcm16, pcm16ToFloat, rms, StreamDownsampler } from "./pcm";
import { liveVoiceUrl } from "./liveVoiceCall";

describe("StreamDownsampler (mic blocks of 128)", () => {
  it("48 kHz → exactly 16 000 samples per second across 128-sample blocks", () => {
    const d = new StreamDownsampler(48_000, 16_000);
    let n = 0;
    for (let i = 0; i < 375; i++) n += d.push(new Float32Array(128).fill(0.5)).length; // 1 s
    expect(n).toBe(16_000);
  });
  it("44.1 kHz → 16 000 per second (±1), values averaged", () => {
    const d = new StreamDownsampler(44_100, 16_000);
    let n = 0;
    let last = 0;
    for (let i = 0; i < 44_100 / 100; i++) {
      const out = d.push(new Float32Array(100).fill(0.25));
      n += out.length;
      if (out.length) last = out[out.length - 1];
    }
    expect(Math.abs(n - 16_000)).toBeLessThanOrEqual(1);
    expect(last).toBeCloseTo(0.25);
  });
  it("same rate is a copy", () => {
    expect(Array.from(new StreamDownsampler(16_000).push(Float32Array.from([1, 2])))).toEqual([1, 2]);
  });
});

describe("PCM conversion for the live voice call", () => {
  it("float → 16-bit: full scale, zero, and clipping", () => {
    expect(Array.from(floatToPcm16(new Float32Array([0, 1, -1, 0.5, 2, -3])))).toEqual([
      0, 32767, -32768, 16384, 32767, -32768,
    ]);
  });

  it("16-bit little-endian bytes → float", () => {
    const pcm = new Int16Array([0, 16384, -32768, 32767]);
    const f = pcm16ToFloat(pcm.buffer);
    expect(f[0]).toBe(0);
    expect(f[1]).toBeCloseTo(0.5, 4);
    expect(f[2]).toBe(-1);
    expect(f[3]).toBeCloseTo(1, 3);
    // An odd trailing byte is ignored, not misread.
    expect(pcm16ToFloat(new Uint8Array([0, 64, 7]).buffer)).toHaveLength(1);
  });

  it("round trip keeps the signal", () => {
    const src = new Float32Array([0.1, -0.25, 0.75, -0.9]);
    const back = pcm16ToFloat(floatToPcm16(src).buffer);
    src.forEach((v, i) => expect(back[i]).toBeCloseTo(v, 3));
  });

  it("downsample 48 kHz → 16 kHz averages groups of 3", () => {
    const out = downsample(new Float32Array([0.3, 0.3, 0.3, -0.6, 0, 0]), 48_000, 16_000);
    expect(out).toHaveLength(2);
    expect(out[0]).toBeCloseTo(0.3, 5);
    expect(out[1]).toBeCloseTo(-0.2, 5);
    expect(downsample(new Float32Array(441), 44_100)).toHaveLength(160);
    expect(Array.from(downsample(new Float32Array([0.5]), 16_000))).toEqual([0.5]);
    expect(() => downsample(new Float32Array(4), 8_000)).toThrow();
  });

  it("chunker hands out steady 100 ms chunks and keeps the rest", () => {
    const c = new Pcm16Chunker();
    expect(c.push(new Float32Array(1000))).toHaveLength(0);
    const out = c.push(new Float32Array(2500));
    expect(out).toHaveLength(2);
    expect(out[0]).toHaveLength(CHUNK_SAMPLES);
    expect(c.push(new Float32Array(1300))).toHaveLength(1);
  });

  it("rms loudness", () => {
    expect(rms(new Float32Array(0))).toBe(0);
    expect(rms(new Float32Array([0.5, -0.5]))).toBeCloseTo(0.5, 6);
  });
});

describe("liveVoiceUrl", () => {
  it("uses ws on http and wss on https, same site", () => {
    expect(liveVoiceUrl({ protocol: "http:", host: "localhost:3100" }, 5, 7)).toBe(
      "ws://localhost:3100/api/v1/live-interview/voice?sessionId=5&cvId=7"
    );
    expect(liveVoiceUrl({ protocol: "https:", host: "x.trycloudflare.com" }, 1, 2)).toMatch(/^wss:\/\/x\.trycloudflare\.com\//);
  });
});
