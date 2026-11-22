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
 * Voice is the browser's built-in speech (free). Browsers without speech
 * recognition (e.g. Firefox) get a single typed-answer box instead.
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
 *  2. Greeting ...................... beginInterview() calls runTurn("") —
 *                                     empty content = "interviewer speaks first"
 *  3. Listen ........................ startRecognition() (Web Speech API, always on)
 *  4. Auto-send after silence ....... the "Silence watcher" effect → runTurn(answer)
 *  5. Stream the reply .............. runTurn() → streamTurn() (SSE from the server)
 *  6. Speak it ...................... speakSentence() per finished sentence
 *  7. End ........................... finish() (hang-up button or the AI ends it)
 *  8. Results ....................... stage "end": Jobs / Skill gap / CV Builder icons
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import SiteFooter from "../components/SiteFooter";
import SiteHeader from "../components/SiteHeader";
import {
  SILENCE_MS,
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
  type CvListItem,
  type OrbMode,
  type SilenceState,
  type TurnLanguage,
} from "../lib/liveInterview";
import {
  finishInterview,
  importToCvBuilder,
  latestReadyCv,
  startSession,
  streamTurn,
  uploadCv,
  type FinishResult,
} from "../lib/liveInterviewApi";
import "./LiveInterview.css";

type Stage = "upload" | "preparing" | "interview" | "finishing" | "end";
type Panel = "jobs" | "gap" | null;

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
const IconSpeaker = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M11 5 6 9H3v6h3l5 4z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M19 5a10 10 0 0 1 0 14" />
  </svg>
);

const STATUS_TEXT: Record<string, string> = {
  missing: "Missing",
  "shown-in-interview": "Shown, not on CV",
  "on-cv": "On your CV",
};

export default function LiveInterview() {
  const navigate = useNavigate();

  const [stage, setStage] = useState<Stage>("upload");
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [mode, setMode] = useState<OrbMode>("idle");
  const [caption, setCaption] = useState("");
  const [heard, setHeard] = useState<SilenceState>(initialSilenceState());
  const [provider, setProvider] = useState<"gemini" | "template" | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [result, setResult] = useState<FinishResult | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [typed, setTyped] = useState("");
  const [busyCv, setBusyCv] = useState(false);
  const [savedCv, setSavedCv] = useState<CvListItem | null>(null);
  const [soundBlocked, setSoundBlocked] = useState(false);

  const fileRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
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
  const finish = useCallback(async () => {
    const sid = sessionRef.current;
    const cvId = cvIdRef.current;
    stopRecognition();
    window.speechSynthesis?.cancel();
    abortRef.current?.abort();
    setOrb("thinking");
    setStage("finishing");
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
  }, [setOrb, stopRecognition]);

  const runTurn = useCallback(
    async (content: string) => {
      const sid = sessionRef.current;
      const cvId = cvIdRef.current;
      if (!sid || !cvId) return;
      setOrb("thinking");
      setCaption("");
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
            shown += t;
            lastReplyRef.current = shown;
            setCaption(shown);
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
            if (content) setCaption("");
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
    if (stage !== "interview" || !navigator.mediaDevices?.getUserMedia) return;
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
  }, [stage, setLevel]);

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
    },
    []
  );

  /* ---- upload / saved CV → interview ----------------------------------- */
  async function beginInterview(cvId: number) {
    cvIdRef.current = cvId;
    setNote("Your interviewer is reading your CV…");
    const s = await startSession(cvId);
    sessionRef.current = s.sessionId;
    stoppedRef.current = false;
    endedRef.current = false;
    langRef.current = "en";
    setSeconds(0);
    setNote(null);
    setStage("interview");
    await runTurn("");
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
    stopRecognition();
    window.speechSynthesis?.cancel();
    abortRef.current?.abort();
    cvIdRef.current = null;
    sessionRef.current = null;
    heardRef.current = initialSilenceState();
    setHeard(heardRef.current);
    setCaption("");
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

  function sendTyped() {
    const t = typed.trim();
    if (!t || modeRef.current !== "listening") return;
    setTyped("");
    void runTurn(t);
  }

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
            <div className="li-caption" aria-live="polite">{caption}</div>
            <div className="li-you">
              {youText} <span className="li-you-interim">{youInterim}</span>
            </div>
            <div className="li-state">{note ?? orbLabel(mode)}</div>
            {!sttSupported && (
              <input
                className="li-typed"
                value={typed}
                placeholder="Voice isn't supported in this browser — type your answer and press Enter"
                onChange={(e) => setTyped(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") sendTyped();
                }}
                aria-label="Your answer"
              />
            )}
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
                {(!result || result.jobs.length === 0) && (
                  <div className="li-empty">{emptyPanelText("jobs", result !== null)}</div>
                )}
                {(result?.jobs ?? []).map((j) => (
                  <div className="li-row" key={j.title}>
                    <div>
                      {j.title}
                      <small>{j.reason}</small>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {panel === "gap" && (
              <div className="li-panel" ref={panelRef}>
                {(!result || result.skillGap.length === 0) && (
                  <div className="li-empty">{emptyPanelText("gap", result !== null)}</div>
                )}
                {(result?.skillGap ?? []).map((s) => (
                  <div className="li-row" key={s.skill}>
                    <div>{s.skill}</div>
                    <span className="li-tag" data-s={s.status}>
                      {STATUS_TEXT[s.status]}
                    </span>
                  </div>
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
