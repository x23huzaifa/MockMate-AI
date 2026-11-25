/**
 * Live interview (/live-interview, protected) — the app's main experience.
 *
 * One action: "Upload CV". Then the interview starts on its own, like a
 * voice call: the interviewer greets the candidate by name and asks
 * questions from the CV; the candidate just talks. Their words appear
 * live as they speak, the answer is sent automatically after a short
 * silence (no submit button), the reply streams in live and is spoken
 * sentence by sentence. No hints or feedback during the interview.
 *
 * End: three icon-only actions — job recommendations, skill gap, and the
 * CV Builder (prefilled from the uploaded CV). Nothing else.
 *
 * Voice (2026-11-22): the main path is a LIVE voice call on the Gemini
 * Live API (lib/liveVoiceCall.ts) — Gemini hears him directly (English,
 * Urdu or both mixed) and answers with its own voice in real time, and he
 * can talk over it. If live voice cannot start, the page falls back on
 * its own to the simple voice mode below: the browser's built-in speech
 * plus a text model.
 *
 * Chat + type (2026-11-22): during the interview every turn shows in a
 * scrolling chat (You / Sara) that fills in live while each side talks,
 * and a type box is always there — a typed answer counts exactly like a
 * spoken one (live mode sends it into the call; simple mode sends it as
 * the next turn). The mic keeps working alongside.
 *
 * Laptop fixes (2026-11-21, first real run):
 * - A returning user is not asked to upload again: his newest parsed CV
 *   is offered as "Start interview" (with a small "Upload new CV").
 * - Speech is unlocked inside the click (Chrome only lets a page speak
 *   after a user gesture), voices are re-read on `voiceschanged`, a
 *   paused synth is resumed, and a blocked voice shows a "Tap for sound"
 *   chip instead of failing silently.
 * - End-screen panels always show something (an honest empty message)
 *   and scroll into view when opened — on a 768px laptop screen they
 *   opened below the fold and looked like dead buttons.
 * - Header/footer: the shared SiteHeader (logo, theme icon, icon-only
 *   account menu) and the thin SiteFooter on the upload + results screens
 *   (hidden during the call so nothing distracts).
 *
 * FLOW MAP (where each step lives in this file):
 *  1. Upload CV / Start interview ... onFile(), onStartSaved() → beginInterview()
 *  2. Live call ..................... beginInterview() → startLiveCall()
 *                                     (Sara greets, listens and replies live;
 *                                     the server saves both sides' words)
 *     If live voice cannot start, steps 3–6 run instead (simple voice mode):
 *  2b. Greeting ..................... runTurn("") — empty content =
 *                                     "interviewer speaks first"
 *  3. Listen ........................ startRecognition() (Web Speech API, always on)
 *  4. Auto-send after silence ....... the "Silence watcher" effect → runTurn(answer)
 *  5. Stream the reply .............. runTurn() → streamTurn() (SSE from the server)
 *  6. Speak it ...................... speakSentence() per finished sentence
 *  7. End ........................... finish() (hang-up button or the AI ends it)
 *                                     → loadResults()
 *  8. Results ....................... stage "end": Jobs / Skill gap / CV Builder icons
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import SiteFooter from "../components/SiteFooter";
import SiteHeader from "../components/SiteHeader";
import {
  SILENCE_MS,
  TYPED_MAX_LENGTH,
  addToChat,
  formatClock,
  initialSilenceState,
  isBargeIn,
  orbLabel,
  recognitionLocaleFor,
  shouldAutoSend,
  silenceReducer,
  spokenSoFar,
  takeSpeakableSentences,
  ttsLangFor,
  emptyPanelText,
  groupSkillGap,
  type ChatLine,
  type CvListItem,
  type OrbMode,
  type SilenceState,
  type TurnLanguage,
} from "../lib/liveInterview";
import { LiveVoiceCall } from "../lib/liveVoiceCall";
import {
  finishInterview,
  importToCvBuilder,
  latestReadyCv,
  liveStatus,
  startSession,
  streamTurn,
  uploadCv,
  type FinishResult,
} from "../lib/liveInterviewApi";
import "./LiveInterview.css";

type Stage = "upload" | "preparing" | "interview" | "finishing" | "end";
type Panel = "jobs" | "gap" | null;
/** "live" = Gemini Live voice call; "text" = browser speech + text model. */
type VoiceMode = "live" | "text";

interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: {
    resultIndex: number;
    results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
  }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

function recognitionCtor(): (new () => RecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => RecognitionLike;
    webkitSpeechRecognition?: new () => RecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function pickVoice(lang: string): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !window.speechSynthesis) return null;
  const voices = window.speechSynthesis.getVoices();
  const base = lang.split("-")[0];
  return (
    voices.find((v) => v.lang === lang && /google|natural|neural/i.test(v.name)) ??
    voices.find((v) => v.lang === lang) ??
    voices.find((v) => v.lang.startsWith(base)) ??
    null
  );
}

/**
 * Chrome only lets a page speak after a user gesture, and the first
 * utterance must be queued INSIDE that gesture. Call this synchronously
 * from a click handler: it queues a silent utterance so the later
 * (async, streamed) sentences are allowed to play.
 */
function unlockSpeech(): void {
  if (typeof window === "undefined" || !window.speechSynthesis) return;
  const synth = window.speechSynthesis;
  try {
    synth.cancel();
    const u = new SpeechSynthesisUtterance(" ");
    u.volume = 0;
    synth.speak(u);
    if (synth.paused) synth.resume();
  } catch {
    /* speech unavailable — the captions still show */
  }
}

function hasUrduVoice(): boolean {
  if (typeof window === "undefined" || !window.speechSynthesis) return false;
  return window.speechSynthesis.getVoices().some((v) => v.lang.startsWith("ur"));
}

/* ---- icons (inline, currentColor) ------------------------------------ */
const IconUpload = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 16V4" /><path d="m6 10 6-6 6 6" /><path d="M4 20h16" />
  </svg>
);
const IconHangup = () => (
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 15c5-5 13-5 18 0l-2.5 2.5-3.5-1.5v-2.5a10 10 0 0 0-6 0V16L5.5 17.5z" />
  </svg>
);
const IconJobs = () => (
  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="7" width="18" height="13" rx="2" /><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /><path d="M3 13h18" />
  </svg>
);
const IconGap = () => (
  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1.5" />
  </svg>
);
const IconCv = () => (
  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6" /><path d="M8 13h8M8 17h5" />
  </svg>
);

const IconPlay = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 5v14l11-7z" />
  </svg>
);
const IconSend = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 12h13" /><path d="m12 5 7 7-7 7" />
  </svg>
);
const IconSpeaker = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M11 5 6 9H3v6h3l5 4z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M19 5a10 10 0 0 1 0 14" />
  </svg>
);

const STATUS_TEXT: Record<string, string> = {
  missing: "To learn or show",
  "shown-in-interview": "Shown in the interview — add it to your CV",
  "on-cv": "Already on your CV",
};

export default function LiveInterview() {
  const navigate = useNavigate();

  const [stage, setStage] = useState<Stage>("upload");
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [mode, setMode] = useState<OrbMode>("idle");
  const [chat, setChat] = useState<ChatLine[]>([]);
  const [heard, setHeard] = useState<SilenceState>(initialSilenceState());
  const [provider, setProvider] = useState<"gemini" | "template" | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [result, setResult] = useState<FinishResult | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [typed, setTyped] = useState("");
  const [busyCv, setBusyCv] = useState(false);
  const [savedCv, setSavedCv] = useState<CvListItem | null>(null);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const [voiceMode, setVoiceMode] = useState<VoiceMode>("text");

  const fileRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const lastReplyRef = useRef("");
  const rootRef = useRef<HTMLDivElement>(null);
  const cvIdRef = useRef<number | null>(null);
  const sessionRef = useRef<number | null>(null);
  const modeRef = useRef<OrbMode>("idle");
  const heardRef = useRef<SilenceState>(initialSilenceState());
  const langRef = useRef<TurnLanguage>("en");
  const recRef = useRef<RecognitionLike | null>(null);
  const recActiveRef = useRef(false);
  const speakingTextRef = useRef("");
  const pendingSpeechRef = useRef(0);
  const streamDoneRef = useRef(false);
  const endedRef = useRef(false);
  const afterSpeechRef = useRef<(() => void) | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const stoppedRef = useRef(false);
  const levelRef = useRef(0);
  const streamingRef = useRef(false);
  const bargedRef = useRef(false);
  const callRef = useRef<LiveVoiceCall | null>(null);
  const finishingRef = useRef(false);
  const sttSupported = recognitionCtor() !== null;

  const setOrb = useCallback((m: OrbMode) => {
    modeRef.current = m;
    setMode(m);
  }, []);

  const setLevel = useCallback((v: number) => {
    levelRef.current = v;
    rootRef.current?.style.setProperty("--level", String(Math.max(0, Math.min(1, v))));
  }, []);

  // Decay the orb level smoothly (it is bumped by mic/speech events).
  useEffect(() => {
    const t = setInterval(() => setLevel(levelRef.current * 0.82), 80);
    return () => clearInterval(t);
  }, [setLevel]);

  // Call timer.
  useEffect(() => {
    if (stage !== "interview") return;
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [stage]);

  // Load voices early (Chrome fills the list asynchronously and fires
  // `voiceschanged` when it is ready; reading it again warms the cache).
  useEffect(() => {
    if (typeof window === "undefined" || !window.speechSynthesis) return;
    const synth = window.speechSynthesis;
    const load = () => synth.getVoices();
    load();
    synth.addEventListener?.("voiceschanged", load);
    return () => synth.removeEventListener?.("voiceschanged", load);
  }, []);

  // Returning user: offer the CV he already uploaded instead of a new upload.
  useEffect(() => {
    let alive = true;
    latestReadyCv()
      .then((cv) => {
        if (alive) setSavedCv(cv);
      })
      .catch(() => {
        /* no list → the Upload CV button still works */
      });
    return () => {
      alive = false;
    };
  }, []);

  // Opened end-screen panel: bring it into view (it can sit below the fold).
  useEffect(() => {
    if (panel) panelRef.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  }, [panel]);

  /* ---- speech recognition (always-on during the call) ---------------- */
  const startRecognition = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor || recActiveRef.current || stoppedRef.current) return;
    const rec = new Ctor();
    rec.lang = recognitionLocaleFor(langRef.current);
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e) => {
      let finalText = "";
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        const t = r[0]?.transcript ?? "";
        if (!t.trim()) continue;
        if (r.isFinal) finalText += ` ${t}`;
        else interim += ` ${t}`;
      }
      const m = modeRef.current;
      if (m === "thinking") return; // reply in flight — ignore
      if (m === "speaking") {
        // Echo of the interviewer's own voice is ignored; real speech
        // from the candidate interrupts the interviewer (barge-in).
        if (!isBargeIn(`${finalText} ${interim}`, speakingTextRef.current)) return;
        window.speechSynthesis?.cancel();
        bargedRef.current = true;
        pendingSpeechRef.current = 0;
        afterSpeechRef.current = null;
        setOrb("listening");
      }
      setLevel(0.9);
      const next = silenceReducer(heardRef.current, {
        type: "result",
        finalText: finalText.trim(),
        interim: interim.trim(),
        at: Date.now(),
      });
      heardRef.current = next;
      setHeard(next);
    };
    rec.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        stoppedRef.current = true;
        setNote("Microphone is blocked. Allow the mic in the address bar, then reload.");
      }
    };
    rec.onend = () => {
      recActiveRef.current = false;
      recRef.current = null;
      // Chrome ends continuous recognition on long silence — restart.
      if (!stoppedRef.current) setTimeout(startRecognition, 250);
    };
    try {
      rec.start();
      recRef.current = rec;
      recActiveRef.current = true;
    } catch {
      recActiveRef.current = false;
    }
  }, [setLevel, setOrb]);

  const restartRecognitionForLanguage = useCallback(() => {
    const rec = recRef.current;
    if (rec && rec.lang !== recognitionLocaleFor(langRef.current)) {
      try {
        rec.abort(); // onend restarts it with the new locale
      } catch {
        /* not running */
      }
    }
  }, []);

  const stopRecognition = useCallback(() => {
    stoppedRef.current = true;
    try {
      recRef.current?.abort();
    } catch {
      /* not running */
    }
    recRef.current = null;
    recActiveRef.current = false;
  }, []);

  /* ---- speaking --------------------------------------------------------- */
  const maybeFinishSpeaking = useCallback(() => {
    if (pendingSpeechRef.current > 0 || !streamDoneRef.current) return;
    const cb = afterSpeechRef.current;
    afterSpeechRef.current = null;
    cb?.();
  }, []);

  const speakSentence = useCallback(
    (text: string) => {
      const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
      if (!synth || !text.trim() || bargedRef.current) return;
      const lang = ttsLangFor(langRef.current, hasUrduVoice());
      const u = new SpeechSynthesisUtterance(text);
      u.lang = lang;
      const v = pickVoice(lang);
      if (v) u.voice = v;
      u.rate = 1;
      u.pitch = 1;
      pendingSpeechRef.current += 1;
      let started = false;
      let settled = false;
      u.onstart = () => {
        started = true;
        setSoundBlocked(false);
        speakingTextRef.current = text;
        if (modeRef.current !== "listening") setOrb("speaking");
      };
      u.onboundary = () => setLevel(0.55 + Math.random() * 0.35);
      const done = () => {
        if (settled) return;
        settled = true;
        pendingSpeechRef.current = Math.max(0, pendingSpeechRef.current - 1);
        maybeFinishSpeaking();
      };
      u.onend = done;
      u.onerror = (e) => {
        // "not-allowed" = Chrome blocked speech (no user gesture yet).
        if ((e as SpeechSynthesisErrorEvent).error === "not-allowed") setSoundBlocked(true);
        done();
      };
      if (synth.paused) synth.resume();
      synth.speak(u);
      // If the browser never starts this sentence (blocked / no audio
      // device), do not leave the call stuck in "speaking".
      const budget = 4000 + text.length * 90;
      setTimeout(() => {
        if (!started && !settled) {
          setSoundBlocked(true);
          done();
        }
      }, budget);
    },
    [maybeFinishSpeaking, setLevel, setOrb]
  );

  /* ---- one interviewer turn -------------------------------------------- */
  /** Fetch jobs + skill gap for the saved transcript and show the end screen. */
  const loadResults = useCallback(async () => {
    const sid = sessionRef.current;
    const cvId = cvIdRef.current;
    callRef.current = null;
    if (!sid || !cvId) return;
    try {
      const r = await finishInterview(sid, cvId);
      setResult(r);
      setStage("end");
      setOrb("idle");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load your results.");
      setStage("end");
      setOrb("idle");
    }
  }, [setOrb]);

  const finish = useCallback(async () => {
    if (finishingRef.current) return;
    finishingRef.current = true;
    stopRecognition();
    window.speechSynthesis?.cancel();
    abortRef.current?.abort();
    setOrb("thinking");
    setStage("finishing");
    const call = callRef.current;
    if (call) {
      // The server saves the last words first, then answers "ended" →
      // onEnded → loadResults().
      call.hangUp();
      return;
    }
    await loadResults();
  }, [loadResults, setOrb, stopRecognition]);

  const runTurn = useCallback(
    async (content: string) => {
      const sid = sessionRef.current;
      const cvId = cvIdRef.current;
      if (!sid || !cvId) return;
      setOrb("thinking");
      if (content) setChat((c) => addToChat(c, "you", content, "turn"));
      setNote(null);
      streamDoneRef.current = false;
      streamingRef.current = true;
      bargedRef.current = false;
      pendingSpeechRef.current = 0;
      let buffer = "";
      let shown = "";
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const listenAgain = () => {
        heardRef.current = initialSilenceState();
        setHeard(heardRef.current);
        if (endedRef.current) {
          void finish();
          return;
        }
        setOrb("listening");
        startRecognition();
      };
      afterSpeechRef.current = listenAgain;
      await streamTurn(
        sid,
        { content, cvId, urduVoice: hasUrduVoice() },
        {
          onMeta: (m) => setProvider(m.provider),
          onDelta: (t) => {
            setChat((c) => addToChat(c, "sara", t, shown ? "piece" : "turn"));
            shown += t;
            lastReplyRef.current = shown;
            buffer += t;
            const { sentences, rest } = takeSpeakableSentences(buffer);
            buffer = rest;
            sentences.forEach(speakSentence);
          },
          onDone: (d) => {
            streamingRef.current = false;
            endedRef.current = d.ended;
            if (d.language !== langRef.current) {
              langRef.current = d.language;
              restartRecognitionForLanguage();
            }
            if (buffer.trim()) speakSentence(buffer.trim());
            buffer = "";
            streamDoneRef.current = true;
            if (bargedRef.current) {
              // He interrupted: keep his words, just keep listening.
              if (endedRef.current) void finish();
              return;
            }
            if (!window.speechSynthesis) listenAgain();
            else maybeFinishSpeaking();
          },
          onError: (msg) => {
            streamingRef.current = false;
            streamDoneRef.current = true;
            pendingSpeechRef.current = 0;
            afterSpeechRef.current = null;
            setNote(msg);
            listenAgain();
          },
        },
        ctrl.signal
      );
    },
    [finish, maybeFinishSpeaking, restartRecognitionForLanguage, setOrb, speakSentence, startRecognition]
  );

  // Silence watcher: auto-send the answer (no submit button).
  useEffect(() => {
    if (stage !== "interview") return;
    const t = setInterval(() => {
      if (modeRef.current !== "listening" || streamingRef.current) return;
      const s = heardRef.current;
      if (shouldAutoSend(s, Date.now(), SILENCE_MS)) {
        const answer = spokenSoFar(s);
        heardRef.current = initialSilenceState();
        setHeard(heardRef.current);
        void runTurn(answer);
      }
    }, 200);
    return () => clearInterval(t);
  }, [stage, runTurn]);

  // Mic level for the orb (optional — if unavailable the orb still animates).
  useEffect(() => {
    // The live call measures its own mic and voice levels.
    if (stage !== "interview" || voiceMode !== "text" || !navigator.mediaDevices?.getUserMedia) return;
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let raf = 0;
    let cancelled = false;
    navigator.mediaDevices
      .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((tr) => tr.stop());
          return;
        }
        stream = s;
        ctx = new AudioContext();
        const an = ctx.createAnalyser();
        an.fftSize = 512;
        ctx.createMediaStreamSource(s).connect(an);
        const data = new Uint8Array(an.frequencyBinCount);
        const loop = () => {
          an.getByteTimeDomainData(data);
          let sum = 0;
          for (const v of data) sum += (v - 128) * (v - 128);
          const rms = Math.sqrt(sum / data.length) / 128;
          if (modeRef.current === "listening") {
            setLevel(Math.max(levelRef.current, Math.min(1, rms * 4)));
          }
          raf = requestAnimationFrame(loop);
        };
        loop();
      })
      .catch(() => {
        /* the orb falls back to its CSS animation */
      });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((tr) => tr.stop());
      void ctx?.close();
    };
  }, [stage, voiceMode, setLevel]);

  // Leaving the page ends the call cleanly.
  useEffect(
    () => () => {
      stoppedRef.current = true;
      try {
        recRef.current?.abort();
      } catch {
        /* ignore */
      }
      window.speechSynthesis?.cancel();
      abortRef.current?.abort();
      callRef.current?.stop();
    },
    []
  );

  /* ---- upload / saved CV → interview ----------------------------------- */
  /** Simple voice mode: browser speech + text model (the fallback). */
  async function startTextMode(message: string | null) {
    callRef.current = null;
    setVoiceMode("text");
    setNote(message);
    await runTurn("");
  }

  /** Main path: the Gemini Live voice call. */
  function startLiveCall(sessionId: number, cvId: number) {
    setVoiceMode("live");
    setProvider("gemini");
    setOrb("thinking");
    setNote("Connecting to your interviewer…");
    setChat([]);
    const call = new LiveVoiceCall({
      onReady: () => {
        setNote(null);
        setOrb("listening");
      },
      onSara: (t) => setChat((c) => addToChat(c, "sara", t, "piece")),
      onYou: (t) => setChat((c) => addToChat(c, "you", t, "piece")),
      onTyped: (t) => setChat((c) => addToChat(c, "you", t, "turn")),
      onNotice: (message) => setNote(message || null),
      onSpeaking: (speaking) => {
        if (!finishingRef.current) setOrb(speaking ? "speaking" : "listening");
      },
      onLevel: (v) => setLevel(Math.max(levelRef.current, v)),
      onEnded: () => {
        finishingRef.current = true;
        setOrb("thinking");
        setStage("finishing");
        void loadResults();
      },
      onError: (message, fallback) => {
        callRef.current = null;
        if (finishingRef.current) {
          void loadResults();
        } else if (fallback) {
          void startTextMode(message);
        } else {
          setNote(message);
          setOrb("idle");
        }
      },
    });
    callRef.current = call;
    void call.start(sessionId, cvId);
  }

  async function beginInterview(cvId: number) {
    cvIdRef.current = cvId;
    setNote("Your interviewer is reading your CV…");
    const s = await startSession(cvId);
    const live = await liveStatus().then((st) => st.live, () => false);
    sessionRef.current = s.sessionId;
    stoppedRef.current = false;
    endedRef.current = false;
    finishingRef.current = false;
    langRef.current = "en";
    setSeconds(0);
    setNote(null);
    setStage("interview");
    if (live) startLiveCall(s.sessionId, cvId);
    else await startTextMode(null);
  }

  async function onFile(file: File) {
    setError(null);
    setNote(null);
    setStage("preparing");
    setOrb("thinking");
    try {
      setNote("Uploading your CV…");
      const cv = await uploadCv(file, (p) => setNote(`Uploading your CV… ${p}%`));
      if (cv.status !== "ready") {
        throw new Error(
          cv.errorMessage ??
            "We couldn't read this CV. Try the DOCX version of your CV."
        );
      }
      setSavedCv({
        id: cv.id,
        status: cv.status,
        originalFilename: cv.originalFilename,
        createdAt: new Date().toISOString(),
      });
      await beginInterview(cv.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
      setStage("upload");
      setOrb("idle");
      setNote(null);
    }
  }

  async function onStartSaved() {
    if (!savedCv) return;
    unlockSpeech(); // inside the click — lets the greeting play
    setError(null);
    setStage("preparing");
    setOrb("thinking");
    try {
      await beginInterview(savedCv.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
      setStage("upload");
      setOrb("idle");
      setNote(null);
    }
  }

  function enableSound() {
    unlockSpeech();
    setSoundBlocked(false);
    const last = lastReplyRef.current.trim();
    if (last && typeof window !== "undefined" && window.speechSynthesis) {
      const u = new SpeechSynthesisUtterance(last);
      u.lang = ttsLangFor(langRef.current, hasUrduVoice());
      const v = pickVoice(u.lang);
      if (v) u.voice = v;
      window.speechSynthesis.speak(u);
    }
  }

  function resetAll() {
    callRef.current?.stop();
    callRef.current = null;
    stopRecognition();
    window.speechSynthesis?.cancel();
    abortRef.current?.abort();
    cvIdRef.current = null;
    sessionRef.current = null;
    heardRef.current = initialSilenceState();
    setHeard(heardRef.current);
    setChat([]);
    setResult(null);
    setPanel(null);
    setError(null);
    setNote(null);
    setProvider(null);
    setOrb("idle");
    setStage("upload");
  }

  async function openCvBuilder() {
    const cvId = cvIdRef.current;
    if (!cvId) {
      navigate("/cv-builder");
      return;
    }
    setBusyCv(true);
    try {
      const docId = await importToCvBuilder(cvId);
      navigate(`/cv-builder?doc=${docId}`);
    } catch {
      navigate("/cv-builder");
    } finally {
      setBusyCv(false);
    }
  }

  /** A typed answer — counts exactly like a spoken one. */
  function sendTyped() {
    const t = typed.trim();
    if (!t) return;
    if (voiceMode === "live") {
      if (callRef.current?.sendText(t)) setTyped("");
      return;
    }
    if (streamingRef.current || (modeRef.current !== "listening" && modeRef.current !== "speaking")) return;
    // Typing over Sara works like talking over her: she stops.
    window.speechSynthesis?.cancel();
    pendingSpeechRef.current = 0;
    afterSpeechRef.current = null;
    heardRef.current = initialSilenceState();
    setHeard(heardRef.current);
    setTyped("");
    void runTurn(t);
  }

  // Keep the newest chat line in view.
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ block: "nearest" });
  }, [chat, heard]);

  const youText = heard.finalText;
  const youInterim = heard.interim;

  return (
    <div className="li-root" ref={rootRef}>
      {/* Shared site header; during the call it carries the call chips
          and hides the account menu so nobody logs out mid-interview. */}
      <SiteHeader onBrandClick={stage === "interview" ? undefined : resetAll} hideAccount={stage === "interview"}>
        {stage === "interview" && (
          <span className="li-chip li-chip-muted" aria-label="Call time">
            {formatClock(seconds)}
          </span>
        )}
        {provider === "template" && stage !== "upload" && (
          <span className="li-chip li-chip-muted" title="Add GEMINI_API_KEY in .env for the real AI interviewer">
            Template mode
          </span>
        )}
        {soundBlocked && stage === "interview" && (
          <button type="button" className="li-chip" onClick={enableSound} aria-label="Turn interviewer sound on">
            <IconSpeaker /> Tap for sound
          </button>
        )}
      </SiteHeader>

      <main className="li-stage">
        <div className="li-orb" data-mode={mode} aria-hidden="true" />

        {(stage === "upload" || stage === "preparing") && (
          <div className="li-content">
            <h1 className="li-title mm-landing-title">
              MockMate
              <br />
              <span className="li-title-soft">interviews</span> that feel real
            </h1>
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void onFile(f);
              }}
            />
            {savedCv ? (
              <>
                <button
                  type="button"
                  className="li-pill"
                  disabled={stage === "preparing"}
                  onClick={() => void onStartSaved()}
                >
                  <span className="li-pill-dot">
                    <IconPlay />
                  </span>
                  {stage === "preparing" ? "Preparing…" : "Start interview"}
                </button>
                <div className="li-saved-cv">
                  <span title="The CV this interview will use">{savedCv.originalFilename}</span>
                  <button
                    type="button"
                    className="li-link-btn"
                    disabled={stage === "preparing"}
                    onClick={() => {
                      unlockSpeech();
                      fileRef.current?.click();
                    }}
                  >
                    Upload new CV
                  </button>
                </div>
              </>
            ) : (
              <button
                type="button"
                className="li-pill"
                disabled={stage === "preparing"}
                onClick={() => {
                  unlockSpeech(); // inside the click — lets the greeting play
                  fileRef.current?.click();
                }}
              >
                <span className="li-pill-dot">
                  <IconUpload />
                </span>
                {stage === "preparing" ? "Preparing…" : "Upload CV"}
              </button>
            )}
            <div className="li-note" aria-live="polite">{note ?? ""}</div>
            {error && <div className="li-error" role="alert">{error}</div>}
          </div>
        )}

        {stage === "interview" && (
          <>
            <div className="li-state">{note ?? orbLabel(mode)}</div>
            <div className="li-chat" role="log" aria-live="polite" aria-label="Interview transcript">
              {chat.map((line, i) => (
                <div key={i} className={`li-msg li-msg-${line.who}`}>
                  <span className="li-msg-who">{line.who === "you" ? "You" : "Sara"}</span>
                  <p>{line.text}</p>
                </div>
              ))}
              {voiceMode === "text" && (youText || youInterim) && (
                <div className="li-msg li-msg-you">
                  <span className="li-msg-who">You</span>
                  <p>
                    {youText} <span className="li-you-interim">{youInterim}</span>
                  </p>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>
            <div className="li-typebar">
              <input
                className="li-typed"
                value={typed}
                maxLength={TYPED_MAX_LENGTH}
                placeholder={sttSupported ? "Type your answer (or just speak) and press Enter" : "Type your answer and press Enter"}
                onChange={(e) => setTyped(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") sendTyped();
                }}
                aria-label="Your answer"
              />
              <button type="button" className="li-send" onClick={sendTyped} disabled={!typed.trim()} aria-label="Send answer">
                <IconSend />
              </button>
            </div>
          </>
        )}

        {stage === "finishing" && (
          <div className="li-content">
            <div className="li-caption">Preparing your results…</div>
          </div>
        )}

        {stage === "end" && (
          <div className="li-content">
            <h1 className="li-title" style={{ fontSize: "clamp(34px, 5vw, 64px)" }}>
              <span className="li-title-soft">Your next step</span>
              <br />
              {result?.targetRole ?? "Results"}
            </h1>
            {error && <div className="li-error" role="alert">{error}</div>}
            <div className="li-icons">
              <button
                type="button"
                className="li-icon-btn"
                aria-label="Job recommendations"
                data-tip="Jobs"
                aria-pressed={panel === "jobs"}
                onClick={() => setPanel(panel === "jobs" ? null : "jobs")}
              >
                <IconJobs />
              </button>
              <button
                type="button"
                className="li-icon-btn"
                aria-label="Skill gap"
                data-tip="Skill gap"
                aria-pressed={panel === "gap"}
                onClick={() => setPanel(panel === "gap" ? null : "gap")}
              >
                <IconGap />
              </button>
              <button
                type="button"
                className="li-icon-btn"
                aria-label="Open CV Builder"
                data-tip="CV Builder"
                disabled={busyCv}
                onClick={() => void openCvBuilder()}
              >
                <IconCv />
              </button>
            </div>
            {panel === "jobs" && (
              <div className="li-panel" ref={panelRef}>
                <h2 className="li-panel-title">Jobs that fit you</h2>
                {(!result || result.jobs.length === 0) && (
                  <div className="li-empty">{emptyPanelText("jobs", result !== null)}</div>
                )}
                {(result?.jobs ?? []).map((j) => (
                  <article className="li-card" key={j.title}>
                    <h3>{j.title}</h3>
                    <p>{j.reason}</p>
                    {j.haveSkills.length > 0 && (
                      <div className="li-chips">
                        <span className="li-chips-label">You have</span>
                        {j.haveSkills.map((x) => (
                          <span className="li-chip" data-s="on-cv" key={x}>{x}</span>
                        ))}
                      </div>
                    )}
                    {j.learnSkills.length > 0 && (
                      <div className="li-chips">
                        <span className="li-chips-label">Learn next</span>
                        {j.learnSkills.map((x) => (
                          <span className="li-chip" data-s="missing" key={x}>{x}</span>
                        ))}
                      </div>
                    )}
                  </article>
                ))}
                {result && result.jobs.length > 0 && result.provider === "template" && (
                  <div className="li-disclaimer">Matched from the words on your CV and in your answers (template).</div>
                )}
              </div>
            )}
            {panel === "gap" && (
              <div className="li-panel" ref={panelRef}>
                <h2 className="li-panel-title">Skill gap{result ? ` for ${result.targetRole}` : ""}</h2>
                {(!result || result.skillGap.length === 0) && (
                  <div className="li-empty">{emptyPanelText("gap", result !== null)}</div>
                )}
                {result && result.skillGap.length > 0 && (
                  <div className="li-gap-bar" aria-hidden="true">
                    {result.skillGap.map((x) => (
                      <span key={x.skill} data-s={x.status} />
                    ))}
                  </div>
                )}
                {groupSkillGap(result?.skillGap ?? []).map((g) => (
                  <section className="li-gap-group" key={g.status}>
                    <h3 className="li-gap-head" data-s={g.status}>
                      {STATUS_TEXT[g.status]} <span>{g.items.length}</span>
                    </h3>
                    {g.items.map((x) => (
                      <div className="li-gap-row" key={x.skill}>
                        <strong>{x.skill}</strong>
                        {x.tip && <small>{x.tip}</small>}
                      </div>
                    ))}
                  </section>
                ))}
                {result && result.skillGap.length > 0 && (
                  <div className="li-disclaimer">
                    {result.disclaimer}
                    {result.provider === "template" ? " (Template estimate — add GEMINI_API_KEY for an AI analysis.)" : ""}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </main>

      {(stage === "upload" || stage === "end") && <SiteFooter />}

      {stage === "interview" && (
        <div className="li-controls">
          <button type="button" className="li-end-call" aria-label="End interview" onClick={() => void finish()}>
            <IconHangup />
          </button>
        </div>
      )}
    </div>
  );
}
