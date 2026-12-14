/**
 * The browser side of the live voice call.
 *
 *   mic → AudioWorklet (public/mic-tap-worklet.js) → 16 kHz PCM chunks →
 *   WebSocket → our server → Gemini Live
 *   Gemini Live → our server → WebSocket → 24 kHz PCM → speakers
 *
 * Playback is scheduled back to back on one AudioContext so Sara's voice
 * is smooth. When he talks over her, Gemini sends "interrupted" and every
 * queued piece of her voice is stopped at once (barge-in).
 *
 * He can also type an answer (sendText): Sara stops, the server saves it
 * like a spoken answer and echoes it back as "typed".
 */
import { MIC_RATE, Pcm16Chunker, StreamDownsampler, VOICE_RATE, pcm16ToFloat, rms } from "./pcm";

export interface LiveCallHandlers {
  /** Gemini accepted the call; Sara is about to speak. */
  onReady(): void;
  /** Live caption pieces: his words / Sara's words. */
  onYou(text: string): void;
  onSara(text: string): void;
  /** His typed answer, accepted by the server (one whole turn). */
  onTyped(text: string): void;
  /** Short status line ("" clears it): reconnecting, a refused typed answer. */
  onNotice(message: string): void;
  /** True while Sara's voice is playing. */
  onSpeaking(speaking: boolean): void;
  /** Loudness 0..1 of whoever is talking (drives the orb). */
  onLevel(level: number): void;
  /** The interview is over (Sara ended it, the time limit, or hang-up). */
  onEnded(): void;
  /**
   * Turn-taking from the server's speech gate: "heard" = his speech
   * started, "thinking" = he finished and it is Sara's turn. Optional.
   */
  onPhase?(phase: "heard" | "thinking"): void;
  /** Plain-words problem. `fallback` = live voice never started: use the text path. */
  onError(message: string, fallback: boolean): void;
}

export const LIVE_VOICE_URL = "/api/v1/live-interview/voice";
/** No "ready" from the server within this time → use the text path. */
export const LIVE_READY_TIMEOUT_MS = 20_000;

/** ws(s)://<this site>/api/v1/live-interview/voice?sessionId=..&cvId=.. */
export function liveVoiceUrl(loc: { protocol: string; host: string }, sessionId: number, cvId: number): string {
  const proto = loc.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${loc.host}${LIVE_VOICE_URL}?sessionId=${sessionId}&cvId=${cvId}`;
}

export class LiveVoiceCall {
  private ws: WebSocket | null = null;
  private micCtx: AudioContext | null = null;
  private playCtx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private playing = new Set<AudioBufferSourceNode>();
  private playAt = 0;
  private ready = false;
  private done = false;
  private readyTimer: ReturnType<typeof setTimeout> | null = null;
  private levelTimer: ReturnType<typeof setInterval> | null = null;
  private voiceLevel = 0;

  constructor(private readonly h: LiveCallHandlers) {}

  /** Open the mic and the call. Errors arrive through onError. */
  async start(sessionId: number, cvId: number): Promise<void> {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
    } catch {
      this.fail("Microphone is blocked. Allow the mic in the address bar, then reload.", false);
      return;
    }
    if (this.done) return this.release();
    this.playCtx = new AudioContext({ sampleRate: VOICE_RATE });
    this.micCtx = new AudioContext();
    void this.playCtx.resume();
    void this.micCtx.resume();

    const ws = new WebSocket(liveVoiceUrl(window.location, sessionId, cvId));
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    this.readyTimer = setTimeout(() => {
      if (!this.ready) this.fail("Live voice did not start in time. Continuing in simple voice mode.", true);
    }, LIVE_READY_TIMEOUT_MS);
    ws.onmessage = (ev) => this.onServer(ev.data);
    ws.onclose = (ev) => {
      if (this.done) return;
      console.warn(`[live-voice] call socket closed (code ${ev.code}${ev.reason ? `: ${ev.reason}` : ""})`);
      if (!this.ready) this.fail("Live voice could not connect. Continuing in simple voice mode.", true);
      else this.fail("The live call dropped. Your answers so far are saved — press the red button to see your results.", false);
    };

    try {
      await this.micCtx.audioWorklet.addModule("/mic-tap-worklet.js");
    } catch {
      this.fail("This browser cannot record for live voice. Continuing in simple voice mode.", true);
      return;
    }
    if (this.done) return;
    const source = this.micCtx.createMediaStreamSource(this.stream);
    const tap = new AudioWorkletNode(this.micCtx, "mic-tap");
    const chunker = new Pcm16Chunker();
    // Keeps the leftover between 128-sample blocks, so 48 kHz → 16 kHz
    // gives exactly 16 000 samples a second (no speed-up of his voice).
    const resample = new StreamDownsampler(this.micCtx.sampleRate, MIC_RATE);
    tap.port.onmessage = (ev: MessageEvent<Float32Array>) => {
      const samples = resample.push(ev.data);
      if (this.playing.size === 0) this.h.onLevel(Math.min(1, rms(samples) * 4));
      // Mic audio flows only once the call is live, and not while muted.
      if (this.muted || !this.ready || this.ws?.readyState !== WebSocket.OPEN) return;
      for (const chunk of chunker.push(samples)) this.ws.send(chunk.buffer);
    };
    source.connect(tap);
    // Orb level while Sara speaks.
    this.levelTimer = setInterval(() => {
      if (this.playing.size > 0) this.h.onLevel(this.voiceLevel);
    }, 80);
  }

  /**
   * He pressed the red button: Sara stops, the server saves the
   * transcript and answers "ended". If the server cannot answer, the call
   * still ends (after a few seconds at most).
   */
  hangUp(): void {
    this.stopPlayback();
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "end" }));
      setTimeout(() => this.finishAfterVoice(), 8000);
    } else {
      this.finishAfterVoice();
    }
  }

  /** His mic stream, so each answer can be recorded for replay. */
  get micStream(): MediaStream | null {
    return this.stream;
  }

  /** Mute button in the chat box: stop sending his mic audio (2026-11-29). */
  private muted = false;
  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  /** A typed answer: Sara stops talking and the text goes to the call. */
  sendText(text: string): boolean {
    if (!this.ready || this.ws?.readyState !== WebSocket.OPEN) return false;
    this.stopPlayback();
    this.ws.send(JSON.stringify({ type: "text", text }));
    return true;
  }

  /** Stop everything now (leaving the page / switching to text mode). */
  stop(): void {
    this.done = true;
    this.release();
  }

  private onServer(data: unknown): void {
    if (data instanceof ArrayBuffer) {
      this.play(data);
      return;
    }
    let m: { type?: string; text?: string; message?: string; fallback?: boolean };
    try {
      m = JSON.parse(String(data));
    } catch {
      return;
    }
    switch (m.type) {
      case "ready":
        if (this.ready) {
          this.h.onNotice(""); // back after a reconnect
          break;
        }
        this.ready = true;
        if (this.readyTimer) clearTimeout(this.readyTimer);
        this.h.onReady();
        break;
      case "reconnecting":
        this.stopPlayback();
        this.h.onNotice("Connection hiccup — reconnecting…");
        break;
      case "notice":
        this.h.onNotice(m.message ?? "");
        break;
      case "typed":
        this.h.onTyped(m.text ?? "");
        break;
      case "heard":
      case "thinking":
        this.h.onPhase?.(m.type);
        break;
      case "you":
        this.h.onYou(m.text ?? "");
        break;
      case "sara":
        this.h.onSara(m.text ?? "");
        break;
      case "interrupted":
        this.stopPlayback();
        break;
      case "ended":
        this.finishAfterVoice();
        break;
      case "error":
        this.fail(m.message ?? "Live voice error.", m.fallback === true);
        break;
    }
  }

  /** Queue one piece of Sara's voice right after the previous one. */
  private play(bytes: ArrayBuffer): void {
    const ctx = this.playCtx;
    if (!ctx || this.done) return;
    const samples = pcm16ToFloat(bytes);
    if (samples.length === 0) return;
    const buffer = ctx.createBuffer(1, samples.length, VOICE_RATE);
    buffer.copyToChannel(samples, 0);
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(ctx.destination);
    const startAt = Math.max(ctx.currentTime + 0.02, this.playAt);
    node.start(startAt);
    this.playAt = startAt + buffer.duration;
    this.voiceLevel = Math.min(1, rms(samples) * 3);
    if (this.playing.size === 0) this.h.onSpeaking(true);
    this.playing.add(node);
    node.onended = () => {
      this.playing.delete(node);
      if (this.playing.size === 0) this.h.onSpeaking(false);
    };
  }

  /** Barge-in: silence Sara immediately. */
  private stopPlayback(): void {
    for (const node of this.playing) {
      try {
        node.stop();
      } catch {
        /* already stopped */
      }
    }
    this.playing.clear();
    this.playAt = 0;
    this.h.onSpeaking(false);
  }

  /** Let her goodbye finish playing, then report the end. */
  private finishAfterVoice(): void {
    if (this.done) return;
    this.done = true;
    const left = this.playCtx ? Math.max(0, this.playAt - this.playCtx.currentTime) : 0;
    setTimeout(() => {
      this.release();
      this.h.onEnded();
    }, left * 1000 + 300);
  }

  private fail(message: string, fallback: boolean): void {
    if (this.done) return;
    this.done = true;
    this.release();
    this.h.onError(message, fallback);
  }

  private release(): void {
    if (this.readyTimer) clearTimeout(this.readyTimer);
    if (this.levelTimer) clearInterval(this.levelTimer);
    this.stopPlayback();
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onclose = null;
      ws.onmessage = null;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close();
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.micCtx?.close();
    void this.playCtx?.close();
    this.micCtx = null;
    this.playCtx = null;
  }
}
