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

/**
 * Streaming version of downsample(): the mic worklet hands over 128
 * samples at a time, and 128 is not a whole multiple of 3 (48 k → 16 k)
 * or 2.75625 (44.1 k → 16 k). Calling downsample() per block drops the
 * fraction each time (~1.6 % of the audio, so his voice ran slightly
 * fast). This keeps the leftover input for the next block instead.
 */
export class StreamDownsampler {
  private carry = new Float32Array(0);
  private readonly ratio: number;
  /** Position (in input samples) of the next output sample, relative to carry[0]. */
  private pos = 0;

  constructor(private readonly fromRate: number, private readonly toRate = MIC_RATE) {
    if (fromRate < toRate) throw new Error("StreamDownsampler: target rate must be lower");
    this.ratio = fromRate / toRate;
  }

  push(input: Float32Array): Float32Array {
    if (this.fromRate === this.toRate) return input.slice();
    const buf = new Float32Array(this.carry.length + input.length);
    buf.set(this.carry);
    buf.set(input, this.carry.length);
    const out: number[] = [];
    while (this.pos + this.ratio <= buf.length) {
      const start = Math.floor(this.pos);
      const end = Math.floor(this.pos + this.ratio);
      let sum = 0;
      for (let j = start; j < end; j++) sum += buf[j];
      out.push(end > start ? sum / (end - start) : 0);
      this.pos += this.ratio;
    }
    const keepFrom = Math.floor(this.pos);
    this.carry = buf.slice(keepFrom);
    this.pos -= keepFrom;
    return Float32Array.from(out);
  }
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
