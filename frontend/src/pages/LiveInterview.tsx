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
import { devanagariToUrdu } from "../../../shared/urduScript";
import { freeLearnLink } from "../lib/learnLinks";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { parseStartStep, stepAction } from "../lib/startStep";
import { api } from "../lib/api";
import SiteFooter from "../components/SiteFooter";
import SiteHeader from "../components/SiteHeader";
import HeroTitle from "../components/HeroTitle";
import {
  SILENCE_MS,
  TYPED_MAX_LENGTH,
  addToChat,
  formatClock,
  initialSilenceState,
  isBargeIn,
  recognitionLocaleFor,
  shouldAutoSend,
  silenceReducer,
  spokenSoFar,
  takeSpeakableSentences,
  ttsLangFor,
  emptyPanelText,
  groupSkillGap,
  resultOverview,
  pastInterviewDate,
  pastInterviewStats,
  type ChatLine,
  type CvListItem,
  type OrbMode,
  type SilenceState,
  type TurnLanguage,
} from "../lib/liveInterview";
import { LiveVoiceCall } from "../lib/liveVoiceCall";
import {
  COACH_MODES,
  COACH_STORAGE_KEY,
  ROLE_MAX_LENGTH,
  roleSuggestions,
  ENGLISH_KIND_TEXT,
  MODE_STORAGE_KEY,
  SESSION_STORAGE_KEY,
  addSpokenAnswer,
  MODE_SETUP_STORAGE_KEY,
  chatFromTurns,
  parseCoachMode,
  parseModeSetup,
  parseSavedSession,
  replaceLastSara,
  showsTypeBox,
  speechRows,
  usesVoice,
  type CoachMode,
  type InterviewMode,
  type ModeSetup,
  type SavedSession,
  type SpokenTiming,
} from "../lib/interviewExtras";
import {
  cvInsights,
  finishInterview,
  getPastResult,
  getCvSkills,
  getSession,
  importToCvBuilder,
  listPastResults,
  latestReadyCv,
  liveStatus,
  startSession,
  streamTurn,
  uploadCv,
  type FinishResult,
  type PastResult,
} from "../lib/liveInterviewApi";
import "./LiveInterview.css";
import "../components/interview/interview.css";
import ChatComposer from "../components/interview/ChatComposer";
import InterviewSidebar from "../components/interview/InterviewSidebar";
import SaraHeader from "../components/interview/SaraHeader";
import { ModeCards, RolePicker } from "../components/interview/ModeCards";
import { ScoreCards, Skeleton } from "../components/interview/ResultParts";
import { comparisonText, previousResult, readinessOf, scoreCards } from "../lib/resultScores";
import { insertPhrase } from "../lib/interviewSidebar";
import { OFFLINE_MESSAGE, useOnline } from "../lib/connectivity";
import { micErrorMessage } from "../lib/micErrors";
import { showToast } from "../lib/toast";
import ProgressChart from "../components/ProgressChart";
import PracticeStreak from "../components/PracticeStreak";
import AnswerReplay from "../components/AnswerReplay";
import { AnswerRecorder, uploadAnswerClip } from "../lib/answerRecorder";

type Stage = "upload" | "preparing" | "interview" | "finishing" | "end";
type Panel = "jobs" | "gap" | "feedback" | "english" | null;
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
const IconFeedback = () => (
  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /><path d="M8 9h8M8 13h5" />
  </svg>
);
const IconEnglish = () => (
  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 19 9 5l5 14" /><path d="M6 14h6" /><path d="m15 16 2 2 4-5" />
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
  missing: "To learn or show",
  "shown-in-interview": "Shown in the interview — add it to your CV",
  "on-cv": "Already on your CV",
};

/** Browser storage can throw (private mode, blocked cookies): never crash. */
/**
 * Ask for the microphone once and let it go again. Returns null when it
 * works, or the easy "how to fix it" message when it is blocked/missing.
 */
async function checkMicrophone(): Promise<ReturnType<typeof micErrorMessage> | null> {
  if (!navigator.mediaDevices?.getUserMedia) return null; // old browser: the page falls back on its own
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
    return null;
  } catch (err) {
    return micErrorMessage(err);
  }
}

function safeStorage<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch {
    return null;
  }
}

export default function LiveInterview() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();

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
  const [past, setPast] = useState<PastResult[]>([]);
  /** True once the "do you already have a CV?" lookup has answered. */
  const [cvChecked, setCvChecked] = useState(false);
  /** The end-screen request failed; the session is still saved → Try again. */
  const [finishFailed, setFinishFailed] = useState(false);
  const stepHandledRef = useRef(false);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const [voiceMode, setVoiceMode] = useState<VoiceMode>("text");
  // 2026-12-15: the "How do you want to talk?" picker was removed from
  // the start screen, so every interview starts as voice + chat. The
  // mic-blocked fallback below can still switch this session to text.
  const [interviewMode, setInterviewMode] = useState<InterviewMode>("both");
  // Coach mode (default) or Real interview — chosen on the start screen,
  // saved with the session on the server.
  const [coachMode, setCoachMode] = useState<CoachMode>(() =>
    // Practice page cards link here with ?mode= — that choice wins.
    params.get("mode")
      ? parseCoachMode(params.get("mode"))
      : parseCoachMode(safeStorage(() => window.localStorage.getItem(COACH_STORAGE_KEY)))
  );
  // Practice page focus (?focus=) and saved job ad (?job=<id>): saved
  // with the session so Sara shapes her questions around them.
  const [practiceFocus] = useState<string>(() => (params.get("focus") ?? "").slice(0, 120));
  // Coaching / Real Interview setup form (2026-12-21): filled on
  // /interview-setup, confirmed on the confirmation card, handed over
  // through sessionStorage. ?autostart=1&cv=<id> starts Sara at once.
  const [modeSetup] = useState<ModeSetup | null>(() => {
    if (params.get("autostart") !== "1") return null;
    const setup = parseModeSetup(
      safeStorage(() => window.sessionStorage.getItem(MODE_SETUP_STORAGE_KEY))
    );
    const cvParam = Number(params.get("cv"));
    return setup && setup.cvId === cvParam ? setup : null;
  });
  const autostartRef = useRef(false);
  const [jobAd, setJobAd] = useState<{ title: string; description: string } | null>(null);
  useEffect(() => {
    const jobId = Number(params.get("job"));
    if (!Number.isInteger(jobId) || jobId <= 0) return;
    let alive = true;
    api<{ jobProfile: { title: string; description: string | null } }>(
      `/api/v1/job-profiles/${jobId}`
    )
      .then((d) => {
        if (alive && d.jobProfile.description) {
          setJobAd({ title: d.jobProfile.title, description: d.jobProfile.description });
        }
      })
      .catch(() => {
        /* job ad gone → normal interview from the CV */
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Job role he is practising for (optional), saved with the session.
  // Always starts blank: he types his own role (suggestions below the
  // field are never pre-selected).
  const [targetRole, setTargetRole] = useState<string>(() =>
    (params.get("role") ?? "").slice(0, 80)
  );
  /** Skills from his CV: role suggestions + the "Your CV skills" card. */
  const [cvSkills, setCvSkills] = useState<string[]>([]);
  /** Every saved result (for the progress chart + "better than last time"). */
  const [allPast, setAllPast] = useState<PastResult[]>([]);
  /** Phone: the "Tips & info" drawer is open. */
  const [drawerOpen, setDrawerOpen] = useState(false);
  /** Voice + text mode: he can mute the mic from the chat box. */
  const [micOn, setMicOn] = useState(true);
  const micOnRef = useRef(true);
  /** Mic blocked / missing: how to fix it + "switch to text". */
  const [micProblem, setMicProblem] = useState<ReturnType<typeof micErrorMessage> | null>(null);
  const online = useOnline();
  // Answer replay (voice call only): one short recording per answer.
  const answerRecRef = useRef(new AnswerRecorder());
  const answerIdxRef = useRef(0);
  /** Stop the running answer recording and save it (owner-only, local disk). */
  const saveAnswerClip = useCallback(() => {
    const sid = sessionRef.current;
    if (!sid || !answerRecRef.current.recording) return Promise.resolve();
    const idx = answerIdxRef.current++;
    return answerRecRef.current.stop().then((blob) => {
      void uploadAnswerClip(sid, idx, blob);
    });
  }, []);
  // Fix 2026-11-29 (QA P1): an interview that was running before a refresh.
  const [resumable, setResumable] = useState<SavedSession | null>(null);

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
  /** Text only: no microphone and no spoken replies. */
  const textOnlyRef = useRef(false);
  /** Measured speaking time (simple voice mode) for words per minute. */
  const timingRef = useRef<SpokenTiming>({ spokenWords: 0, spokenSeconds: 0 });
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

  // Past interviews (fix P0-2): reload whenever the upload screen shows,
  // so a just-finished interview appears after "back to start".
  useEffect(() => {
    if (stage !== "upload") return;
    let alive = true;
    listPastResults()
      .then((rows) => {
        if (alive) {
          setPast(rows.slice(0, 5));
          setAllPast(rows);
        }
      })
      .catch(() => {
        /* no list (e.g. migration not run yet) → simply hide it */
      });
    return () => {
      alive = false;
    };
  }, [stage]);

  async function openPast(id: number) {
    try {
      const data = await getPastResult(id);
      cvIdRef.current = data.cvId;
      setResult(data.result);
      setPanel(null);
      setError(null);
      setStage("end");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not open that interview.");
    }
  }

  // Profile dashboard "View Report" links here with ?result=<id>:
  // open that saved report once, then drop the param.
  const resultHandledRef = useRef(false);
  useEffect(() => {
    const id = Number(params.get("result"));
    if (!Number.isInteger(id) || id <= 0 || resultHandledRef.current) return;
    resultHandledRef.current = true;
    setParams({}, { replace: true });
    void openPast(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  // His CV skills: role suggestions + the "Your CV skills" card.
  useEffect(() => {
    if (!savedCv) return;
    let alive = true;
    getCvSkills(savedCv.id)
      .then((skills) => {
        if (alive) setCvSkills(skills);
      })
      .catch(() => {
        /* suggestions just use the common roles */
      });
    return () => {
      alive = false;
    };
  }, [savedCv]);

  // Returning user: offer the CV he already uploaded instead of a new upload.
  useEffect(() => {
    let alive = true;
    latestReadyCv()
      .then((cv) => {
        if (alive) setSavedCv(cv);
      })
      .catch(() => {
        /* no list → the Upload CV button still works */
      })
      .finally(() => {
        if (alive) setCvChecked(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  // Resume after refresh: if this tab had an interview running, ask the
  // server whether it is still open (own session only, not finished).
  useEffect(() => {
    const saved = parseSavedSession(safeStorage(() => window.sessionStorage.getItem(SESSION_STORAGE_KEY)));
    if (!saved) return;
    let alive = true;
    getSession(saved.sessionId)
      .then((s) => {
        if (!alive) return;
        if (s.finished || s.turns.length === 0) forgetSession();
        else setResumable(saved);
      })
      .catch(() => forgetSession());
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
    if (!Ctor || recActiveRef.current || stoppedRef.current || textOnlyRef.current) return;
    const rec = new Ctor();
    rec.lang = recognitionLocaleFor(langRef.current);
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e) => {
      let finalText = "";
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        // Urdu fix: browser speech-to-text may write Urdu in Hindi letters.
        const t = devanagariToUrdu(r[0]?.transcript ?? "");
        if (!t.trim()) continue;
        if (r.isFinal) finalText += ` ${t}`;
        else interim += ` ${t}`;
      }
      const m = modeRef.current;
      if (!micOnRef.current) return; // he muted the mic in the chat box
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
      if (!synth || !text.trim() || bargedRef.current || textOnlyRef.current) return;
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
      const timing = timingRef.current.spokenWords > 0 ? timingRef.current : null;
      const r = await finishInterview(sid, cvId, timing);
      forgetSession();
      setResult(r);
      setFinishFailed(false);
      setError(null);
      setStage("end");
      setOrb("idle");
    } catch (e) {
      // Fix 2026-11-29: the old message ("signal timed out") left him
      // nowhere to go. The session and turns are saved, so offer Try again.
      const msg = e instanceof Error && e.name !== "TimeoutError" && !/timed out/i.test(e.message)
        ? e.message
        : "Your results are taking too long.";
      const sep = /[.!?]$/.test(msg.trim()) ? " " : ". ";
      setError(`${msg.trim()}${sep}Your interview is saved — tap Try again.`);
      setFinishFailed(true);
      setStage("end");
      setOrb("idle");
    }
  }, [setOrb]);

  const retryFinish = useCallback(async () => {
    setError(null);
    setFinishFailed(false);
    setStage("finishing");
    setOrb("thinking");
    await loadResults();
  }, [loadResults, setOrb]);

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
          onReplace: (text) => {
            // The server swapped a Hindi-script reply for a safe line.
            window.speechSynthesis?.cancel();
            pendingSpeechRef.current = 0;
            buffer = "";
            shown = text;
            lastReplyRef.current = text;
            setChat((c) => replaceLastSara(c, text));
            speakSentence(text);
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
          onError: (msg, _code, sessionClosed) => {
            streamingRef.current = false;
            streamDoneRef.current = true;
            pendingSpeechRef.current = 0;
            afterSpeechRef.current = null;
            if (sessionClosed) {
              // The opening failed and the server removed the empty
              // session: go back to the start screen with the reason.
              backToStart(msg);
              return;
            }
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
        timingRef.current = addSpokenAnswer(timingRef.current, answer, s.firstHeardAt, s.lastHeardAt);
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
    if (stage !== "interview" || voiceMode !== "text" || textOnlyRef.current || !navigator.mediaDevices?.getUserMedia) return;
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
  function startLiveCall(sessionId: number, cvId: number, earlier: ChatLine[] = []) {
    // Replay numbering starts after answers already given (resume).
    answerIdxRef.current = earlier.filter((l) => l.who === "you").length;
    setVoiceMode("live");
    setProvider("gemini");
    setOrb("thinking");
    setNote("Connecting to your interviewer…");
    setChat(earlier);
    const call = new LiveVoiceCall({
      onReady: () => {
        setNote(null);
        setOrb("listening");
      },
      onSara: (t) => setChat((c) => addToChat(c, "sara", t, "piece")),
      onYou: (t) => setChat((c) => addToChat(c, "you", t, "piece")),
      onTyped: (t) => setChat((c) => addToChat(c, "you", t, "turn")),
      onNotice: (message) => setNote(message || null),
      onPhase: (phase) => {
        if (finishingRef.current) return;
        // Replay: record while he speaks, save when he is done.
        if (phase === "heard") answerRecRef.current.start(callRef.current?.micStream ?? null);
        else void saveAnswerClip();
        if (phase === "heard") {
          setNote(null);
          setOrb("listening");
        } else {
          // He finished: show that Sara got it and is answering.
          setOrb("thinking");
        }
      },
      onSpeaking: (speaking) => {
        if (!finishingRef.current) setOrb(speaking ? "speaking" : "listening");
      },
      onLevel: (v) => setLevel(Math.max(levelRef.current, v)),
      onEnded: () => {
        void saveAnswerClip();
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

  /** Reset the per-interview refs before a new or resumed interview. */
  function prepareCall(sessionId: number, cvId: number, mode: InterviewMode) {
    cvIdRef.current = cvId;
    sessionRef.current = sessionId;
    stoppedRef.current = false;
    endedRef.current = false;
    finishingRef.current = false;
    textOnlyRef.current = !usesVoice(mode);
    timingRef.current = { spokenWords: 0, spokenSeconds: 0 };
    langRef.current = "en";
    // Remember it for this tab, so a refresh can resume (cleared on finish).
    safeStorage(() =>
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ sessionId, cvId, mode }))
    );
    setSeconds(0);
    setNote(null);
    setStage("interview");
  }

  async function beginInterview(cvId: number, modeOverride?: InterviewMode) {
    const mode = modeOverride ?? interviewMode;
    cvIdRef.current = cvId;
    // Voice modes: check the microphone first, so a blocked mic gives a
    // clear "how to allow it" message instead of a silent call.
    if (usesVoice(mode)) {
      const problem = await checkMicrophone();
      if (problem) {
        setMicProblem(problem);
        setStage("upload");
        setOrb("idle");
        setNote(null);
        return;
      }
    }
    setMicProblem(null);
    setNote("Your interviewer is reading your CV…");
    const s = await startSession(cvId, coachMode, targetRole.trim(), mode, {
      jobDescription: jobAd?.description ?? "",
      practiceFocus,
      setup: modeSetup && modeSetup.cvId === cvId ? modeSetup : null,
    });
    if (modeSetup) {
      // One use only: a refresh must not start a second setup session.
      safeStorage(() => window.sessionStorage.removeItem(MODE_SETUP_STORAGE_KEY));
    }
    // Text only never opens the voice call.
    const live = usesVoice(mode) && (await liveStatus().then((st) => st.live, () => false));
    prepareCall(s.sessionId, cvId, mode);
    if (live) startLiveCall(s.sessionId, cvId);
    else await startTextMode(null);
  }

  /** Carry on the interview that was running before the page refresh. */
  async function resumeInterview() {
    const saved = resumable;
    if (!saved) return;
    unlockSpeech(); // inside the click — lets Sara's voice play
    setResumable(null);
    setError(null);
    setStage("preparing");
    setOrb("thinking");
    try {
      const s = await getSession(saved.sessionId);
      if (s.finished || s.turns.length === 0) {
        backToStart("That interview has already finished. Start a new one.");
        return;
      }
      const earlier = chatFromTurns(s.turns);
      setCoachMode(s.coachMode);
      setTargetRole(s.targetRole ?? "");
      setInterviewMode(saved.mode);
      prepareCall(saved.sessionId, saved.cvId, saved.mode);
      if (s.full) {
        // No questions left: go straight to the results.
        void finish();
        return;
      }
      const live = usesVoice(saved.mode) && (await liveStatus().then((st) => st.live, () => false));
      if (live) {
        startLiveCall(saved.sessionId, saved.cvId, earlier);
        return;
      }
      // Simple mode: show the chat again and wait for his answer to
      // Sara's last question (no new greeting, no new session).
      callRef.current = null;
      setVoiceMode("text");
      setChat(earlier);
      const lastSara = [...earlier].reverse().find((l) => l.who === "sara")?.text ?? "";
      lastReplyRef.current = lastSara;
      setNote("Welcome back — carry on with your answer.");
      setOrb("listening");
      startRecognition();
    } catch (e) {
      backToStart(e instanceof Error ? e.message : "Could not resume that interview.");
    }
  }

  /** Forget the saved session (finished, reset or gone). */
  function forgetSession() {
    safeStorage(() => window.sessionStorage.removeItem(SESSION_STORAGE_KEY));
    setResumable(null);
  }

  /** Stop everything and show the start screen with a message. */
  function backToStart(message: string | null) {
    resetAll();
    setError(message);
  }

  function pickCoach(m: CoachMode) {
    setCoachMode(m);
    safeStorage(() => window.localStorage.setItem(COACH_STORAGE_KEY, m));
  }

  function pickRole(r: string) {
    setTargetRole(r.slice(0, ROLE_MAX_LENGTH));
  }

  /** Mute / unmute his mic (voice + text mode, from the chat box). */
  function toggleMic() {
    const next = !micOnRef.current;
    micOnRef.current = next;
    setMicOn(next);
    callRef.current?.setMuted(!next);
  }

  /** Results → PDF file (jsPDF is loaded only when he asks for it). */
  async function downloadResultsPdf() {
    if (!result) return;
    try {
      const m = await import("../lib/resultsPdf");
      const blob = m.resultsPdfToBlob(m.buildResultsPdf(result));
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = m.resultsPdfFilename();
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast("Results PDF downloaded", "ok");
    } catch {
      showToast("Could not make the PDF. Try again.", "error");
    }
  }

  /** Blocked mic → switch to Text only and start straight away. */
  function switchToText() {
    pickMode("text");
    setMicProblem(null);
    if (savedCv) {
      setStage("preparing");
      void beginInterview(savedCv.id, "text").catch((e) => {
        setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
        setStage("upload");
      });
    }
  }

  function pickMode(m: InterviewMode) {
    setInterviewMode(m);
    safeStorage(() => window.localStorage.setItem(MODE_STORAGE_KEY, m));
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

  /** Landing step 3 without an interview: jobs + skill gap from the CV. */
  async function showCvInsights(cvId: number) {
    setError(null);
    setStage("finishing");
    setOrb("thinking");
    try {
      const r = await cvInsights(cvId);
      cvIdRef.current = cvId;
      sessionRef.current = null;
      setResult(r);
      setFinishFailed(false);
      setPanel("jobs");
      setStage("end");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load your next steps.");
      setStage("upload");
    } finally {
      setOrb("idle");
    }
  }

  // Landing-page steps (?step=upload|talk|next): run once, after we know
  // whether a ready CV exists, then drop the param so a refresh does not
  // repeat it.
  useEffect(() => {
    const step = parseStartStep(params.get("step"));
    if (!step || stepHandledRef.current || !cvChecked || stage !== "upload") return;
    stepHandledRef.current = true;
    setParams({}, { replace: true });
    const action = stepAction(step, savedCv !== null);
    if (action === "pick-file") {
      setNote("Choose your CV (PDF or Word).");
      // Browsers may block a picker that was not opened by a click; the
      // Upload button is right there in that case.
      try {
        fileRef.current?.click();
      } catch {
        /* the button still works */
      }
    } else if (action === "ask-upload") {
      setNote(step === "talk" ? "Upload your CV first — then Sara starts the interview." : "Upload your CV first — then you will see jobs and skills to learn.");
    } else if (action === "start-call") {
      void onStartSaved();
    } else if (savedCv) {
      void showCvInsights(savedCv.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, cvChecked, stage, savedCv]);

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

  // Confirmation card -> here: start Sara straight away with the
  // setup form's CV (the mic was already tested on that card; a
  // blocked mic still falls back through beginInterview's own check).
  useEffect(() => {
    if (!modeSetup || autostartRef.current || stage !== "upload") return;
    autostartRef.current = true;
    setParams({}, { replace: true });
    setSavedCv({
      id: modeSetup.cvId,
      status: "ready",
      originalFilename: modeSetup.cvName || "Your CV",
      createdAt: new Date().toISOString(),
    });
    setError(null);
    setStage("preparing");
    setOrb("thinking");
    setNote(
      modeSetup.mode === "coach"
        ? "Sara is getting your coaching session ready…"
        : modeSetup.mode === "teach"
          ? "Sara is getting your English session ready…"
          : "Sara is getting your real interview ready…"
    );
    void beginInterview(modeSetup.cvId).catch((e) => {
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
      setStage("upload");
      setOrb("idle");
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modeSetup, stage]);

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
    forgetSession();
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
    setFinishFailed(false);
    setPanel(null);
    setError(null);
    setNote(null);
    setProvider(null);
    setOrb("idle");
    setStage("upload");
  }

  async function openCvBuilder(cvIdOverride?: number | null) {
    const cvId = cvIdOverride ?? cvIdRef.current;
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
        {stage === "interview" && (
          <span className="li-chip li-chip-muted" title="Chosen on the start screen">
            {COACH_MODES.find((m) => m.id === coachMode)?.short}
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

      <main className={stage === "interview" ? "li-stage li-stage-call" : "li-stage"}>
        {stage !== "interview" && <div className="li-orb" data-mode={mode} aria-hidden="true" />}

        {(stage === "upload" || stage === "preparing") && (
          <div className="li-content">
            <HeroTitle />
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
            {resumable && stage === "upload" && (
              <div className="li-resume" role="status">
                <span>Your last interview was cut off.</span>
                <button type="button" className="li-pill li-pill-small" onClick={() => void resumeInterview()}>
                  Resume interview
                </button>
                <button type="button" className="li-link-btn" onClick={forgetSession}>
                  Dismiss
                </button>
              </div>
            )}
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
            {(practiceFocus || jobAd) && (
              <div className="li-resume" role="status">
                <span>
                  {jobAd
                    ? `Practising for: ${jobAd.title} (from your saved job ad)`
                    : `Practice focus: ${practiceFocus}`}
                </span>
              </div>
            )}
            <span className="mm-pick-label">Interview style</span>
            <ModeCards value={coachMode} onChange={pickCoach} disabled={stage === "preparing"} />
            {coachMode !== "friend" && coachMode !== "teach" && (
              <RolePicker
                value={targetRole}
                onChange={pickRole}
                suggestions={roleSuggestions(null, cvSkills, 6)}
                disabled={stage === "preparing"}
              />
            )}
            {!online && <div className="li-error" role="alert">{OFFLINE_MESSAGE}</div>}
            {micProblem && (
              <div className="li-error mm-mic-problem" role="alert">
                <strong>{micProblem.title}</strong>
                <ol>
                  {micProblem.steps.map((st) => (
                    <li key={st}>{st}</li>
                  ))}
                </ol>
                <button type="button" className="mm-btn mm-btn-ghost" onClick={switchToText}>
                  Switch to Text only
                </button>
              </div>
            )}
            <div className="li-note" aria-live="polite">{note ?? ""}</div>
            {error && <div className="li-error" role="alert">{error}</div>}
            {stage === "upload" && <PracticeStreak />}
            {stage === "upload" && past.length > 0 && (
              <section className="li-past" aria-label="Past interviews">
                <h2 className="li-past-title">Past interviews</h2>
                <ProgressChart results={allPast} />
                <ul>
                  {past.map((p) => (
                    <li key={p.id}>
                      <button type="button" className="li-past-row" onClick={() => void openPast(p.id)}>
                        <strong>{p.targetRole}</strong>
                        <span>{pastInterviewStats(p)}</span>
                        <time dateTime={p.createdAt}>{pastInterviewDate(p.createdAt)}</time>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}

        {stage === "interview" && (
          <div className="mm-call">
           <section className="mm-call-main" aria-label="Interview">
            <SaraHeader state={mode} note={note} />
            {!online && (
              <div className="li-error mm-offline" role="alert">
                {OFFLINE_MESSAGE}
              </div>
            )}
            <div className="mm-mobile-bar">
              <button type="button" className="mm-btn mm-btn-ghost mm-drawer-btn" aria-expanded={drawerOpen} onClick={() => setDrawerOpen(true)}>
                Tips &amp; info
              </button>
            </div>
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
            {(showsTypeBox(interviewMode) || (voiceMode === "text" && !sttSupported)) && (
              <ChatComposer
                value={typed}
                onChange={setTyped}
                onSend={sendTyped}
                maxLength={TYPED_MAX_LENGTH}
                placeholder={sttSupported && usesVoice(interviewMode) ? "Type your answer, or just speak…" : "Type your answer…"}
                showMic={usesVoice(interviewMode)}
                micOn={micOn}
                onToggleMic={toggleMic}
                disabled={!online}
              />
            )}
           </section>
            <button
              type="button"
              className="mm-drawer-backdrop"
              data-open={drawerOpen ? "yes" : "no"}
              aria-label="Close tips"
              tabIndex={drawerOpen ? 0 : -1}
              onClick={() => setDrawerOpen(false)}
            />
            <aside className="mm-call-side" data-open={drawerOpen ? "yes" : "no"} aria-label="Tips and info">
              <button type="button" className="mm-btn mm-btn-ghost mm-drawer-close" onClick={() => setDrawerOpen(false)}>
                Close
              </button>
              <InterviewSidebar
                coachMode={coachMode}
                targetRole={targetRole}
                clock={formatClock(seconds)}
                chat={chat}
                cvSkills={cvSkills}
                micStatus={!usesVoice(interviewMode) ? "Text only — no microphone" : micOn ? "Microphone on" : "Microphone muted"}
                online={online}
                onEnd={() => void finish()}
                onPhrase={showsTypeBox(interviewMode) ? (q) => { setTyped((t) => insertPhrase(t, q)); setDrawerOpen(false); } : null}
              />
            </aside>
          </div>
        )}

        {stage === "finishing" && (
          <div className="li-content">
            <div className="li-caption">Preparing your results…</div>
            <Skeleton lines={4} label="Preparing your results" />
          </div>
        )}

        {stage === "end" && (
          <div className="li-content">
            <h1 className="li-title li-title-end" style={{ fontSize: "clamp(34px, 5vw, 64px)" }}>
              <span className="li-title-soft">{result?.mode === "friend" || result?.mode === "teach" ? "Nice chat!" : "Your next step"}</span>
              <br />
              {result?.mode === "teach" ? "Your English guidance" : result?.mode === "friend" ? "English tips" : result?.targetRole || "Results"}
            </h1>
            {error && <div className="li-error" role="alert">{error}</div>}
            {(() => {
              const o = resultOverview(result);
              if (!o) return null;
              return (
                <div className="li-overview" aria-label="Result overview">
                  <div><strong>{o.toLearn}</strong><span>skills to learn</span></div>
                  {o.topMatch !== null && (
                    <div><strong>{o.topMatch}%</strong><span>best job match</span></div>
                  )}
                </div>
              );
            })()}
            {result && (
              <ScoreCards
                cards={scoreCards(result)}
                comparison={comparisonText(readinessOf(result), previousResult(allPast, sessionRef.current))}
              />
            )}
            {result && voiceMode === "live" && sessionRef.current && result.mode !== "friend" && (
              <AnswerReplay sessionId={sessionRef.current} answerCount={Math.max(answerIdxRef.current, 1)} />
            )}
            {finishFailed && (
              <button type="button" className="li-pill li-retry" onClick={() => void retryFinish()}>
                Try again
              </button>
            )}
            {result && result.source === "cv" && (
              <div className="li-note">From your CV only — talk to Sara for a fuller picture.</div>
            )}
            {result && result.saved === false && result.source !== "cv" && (
              <div className="li-note">This result could not be saved — run <code>pnpm db:migrate</code> once, then restart.</div>
            )}
            <div className="li-icons">
              {result?.mode !== "friend" && result?.mode !== "teach" && (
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
              )}
              {result?.mode !== "friend" && result?.mode !== "teach" && (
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
              )}
              {result?.mode !== "friend" && result?.mode !== "teach" && (
              <button
                type="button"
                className="li-icon-btn"
                aria-label="Answer feedback"
                data-tip="Feedback"
                aria-pressed={panel === "feedback"}
                onClick={() => setPanel(panel === "feedback" ? null : "feedback")}
              >
                <IconFeedback />
              </button>
              )}
              {result?.englishCheck && (
                <button
                  type="button"
                  className="li-icon-btn"
                  aria-label={result.mode === "teach" ? "English guidance" : result.mode === "friend" ? "English tips from our chat" : "English check"}
                  data-tip={result.mode === "teach" ? "English guidance" : result.mode === "friend" ? "English tips" : "English check"}
                  aria-pressed={panel === "english"}
                  onClick={() => setPanel(panel === "english" ? null : "english")}
                >
                  <IconEnglish />
                </button>
              )}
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
              <button
                type="button"
                className="li-icon-btn"
                aria-label="Download results as PDF"
                data-tip="PDF"
                disabled={!result}
                onClick={() => void downloadResultsPdf()}
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 4v11" /><path d="m7 10 5 5 5-5" /><path d="M5 20h14" />
                </svg>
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
                    <h3>
                      {j.title}
                      {typeof j.matchPercent === "number" && (
                        <span className="li-match" title="Share of this role's core skills you have">{j.matchPercent}% match</span>
                      )}
                    </h3>
                    <p><span className="li-why">Why it fits: </span>{j.reason}</p>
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
                        {x.status === "missing" && (
                          <a className="li-learn" href={freeLearnLink(x.skill)} target="_blank" rel="noopener noreferrer">
                            Free course
                          </a>
                        )}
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
            {panel === "english" && result?.englishCheck && (
              <div className="li-panel" ref={panelRef}>
                <h2 className="li-panel-title">{result.mode === "teach" ? "Your English guidance" : result.mode === "friend" ? "English tips from our chat" : "English check"}</h2>
                {result.englishCheck.items.length === 0 && (
                  <div className="li-empty">
                    {result.englishCheck.checkedAnswers === 0
                      ? "No English answers to check."
                      : result.englishCheck.source === "template"
                        ? "The simple checks found no mistakes."
                        : "No clear mistakes found — well done."}
                  </div>
                )}
                {result.englishCheck.items.map((x, i) => (
                  <article className="li-card li-feedback" key={i}>
                    <h3>{ENGLISH_KIND_TEXT[x.kind] ?? "Sentence"}</h3>
                    <p className="li-fb-a"><span className="li-why">You said: </span>“{x.said}”</p>
                    <p><span className="li-why">Better: </span>{x.better}</p>
                    <small className="li-fb-meta">{x.why}</small>
                  </article>
                ))}
                {result.englishGuidance && (
                  <>
                    <article className="li-card li-feedback">
                      <h3>Your weak areas</h3>
                      <ul>
                        {result.englishGuidance.weakAreas.map((w) => (
                          <li key={w}>{w}</li>
                        ))}
                      </ul>
                    </article>
                    <article className="li-card li-feedback">
                      <h3>Your improvement plan</h3>
                      <ul>
                        {result.englishGuidance.plan.map((w) => (
                          <li key={w}>{w}</li>
                        ))}
                      </ul>
                    </article>
                  </>
                )}
                <div className="li-disclaimer">
                  Only your own words are quoted.
                  {result.englishCheck.skippedUrdu > 0
                    ? ` ${result.englishCheck.skippedUrdu} Urdu answer${result.englishCheck.skippedUrdu === 1 ? " was" : "s were"} not grammar-checked.`
                    : ""}
                  {result.englishCheck.source === "template"
                    ? " Simple rule checks only (common tense, article and filler mistakes) — add GEMINI_API_KEY for a full check."
                    : ""}
                </div>
              </div>
            )}
            {panel === "feedback" && (
              <div className="li-panel" ref={panelRef}>
                <h2 className="li-panel-title">How you answered</h2>
                {speechRows(result?.speech).length > 0 && (
                  <dl className="li-speech">
                    {speechRows(result?.speech).map((r) => (
                      <div key={r.label} title={r.note}>
                        <dt>{r.label}</dt>
                        <dd>{r.value}</dd>
                        {r.note && <small>{r.note}</small>}
                      </div>
                    ))}
                  </dl>
                )}
                {(result?.answerFeedback ?? []).length === 0 && (
                  <div className="li-empty">
                    {result ? "No answers to review yet — answer a few questions first." : emptyPanelText("jobs", false)}
                  </div>
                )}
                {(result?.answerFeedback ?? []).map((f) => (
                  <article className="li-card li-feedback" key={f.n}>
                    <h3>Answer {f.n}</h3>
                    {f.question && <p className="li-fb-q">{f.question}</p>}
                    <p className="li-fb-a">“{f.answer}”</p>
                    <p><span className="li-why">Good: </span>{f.good}</p>
                    <p><span className="li-why">Improve: </span>{f.improve}</p>
                    {f.betterLine && <p><span className="li-why">Try saying: </span>{f.betterLine}</p>}
                    <small className="li-fb-meta">
                      {f.words} words · {f.fillers} fillers · STAR {f.starScore}/4
                    </small>
                  </article>
                ))}
                {result && (result.answerFeedback ?? []).length > 0 && (
                  <div className="li-disclaimer">
                    Counted from the text of your answers (no audio analysis).
                    {result.answerFeedback!.some((f) => f.source === "template") ? " Template wording where the AI did not answer." : ""}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </main>

      {(stage === "upload" || stage === "end") && <SiteFooter />}

      {stage === "interview" && (
        <div className="li-controls mm-mobile-only">
          <button type="button" className="li-end-call" aria-label="End interview" onClick={() => void finish()}>
            <IconHangup />
          </button>
        </div>
      )}
    </div>
  );
}
