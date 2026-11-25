/**
 * Audio format helpers for the live voice call — pure, no browser APIs.
 *
 * Gemini Live wants the microphone as 16-bit PCM, mono, 16 000 samples per
 * second, and sends its voice back as 16-bit PCM, mono, 24 000 per second.
 * The browser works in 32-bit floats (-1..1) at its own rate (usually
 * 48 000), so we convert both ways here.
 */

export const MIC_RATE = 16_000;
export const VOICE_RATE = 24_000;
/** Mic audio is sent in ~100 ms pieces (1600 samples at 16 kHz). */
export const CHUNK_SAMPLES = 1600;

/**
 * Lower the sample rate by averaging each group of input samples (a
 * simple low-pass, so speech stays clear). Same rate → a copy.
 */
export function downsample(input: Float32Array, fromRate: number, toRate = MIC_RATE): Float32Array {
  if (fromRate === toRate) return input.slice();
  if (fromRate < toRate) throw new Error("downsample: target rate must be lower");
  const ratio = fromRate / toRate;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    out[i] = end > start ? sum / (end - start) : 0;
  }
  return out;
}

/** Floats (-1..1) → 16-bit integers, clipped. */
export function floatToPcm16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i]));
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}

/** 16-bit little-endian PCM bytes → floats (-1..1). An odd last byte is ignored. */
export function pcm16ToFloat(bytes: ArrayBufferLike): Float32Array<ArrayBuffer> {
  const view = new DataView(bytes);
  const n = Math.floor(bytes.byteLength / 2);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = view.getInt16(i * 2, true) / 0x8000;
  return out;
}

/** Loudness 0..1 (root mean square), drives the orb. */
export function rms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length);
}

/**
 * Collects 16 kHz samples and hands out fixed ~100 ms PCM16 chunks, so the
 * server gets steady, small packets instead of one per audio callback.
 */
export class Pcm16Chunker {
  private buf = new Float32Array(0);

  constructor(private readonly size = CHUNK_SAMPLES) {}

  /** Add samples; returns zero or more finished chunks. */
  push(samples: Float32Array): Int16Array[] {
    const joined = new Float32Array(this.buf.length + samples.length);
    joined.set(this.buf);
    joined.set(samples, this.buf.length);
    const out: Int16Array[] = [];
    let at = 0;
    while (joined.length - at >= this.size) {
      out.push(floatToPcm16(joined.subarray(at, at + this.size)));
      at += this.size;
    }
    this.buf = joined.slice(at);
    return out;
  }
}
