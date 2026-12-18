/**
 * Public landing page (/) — what a visitor sees before signing in.
 *
 * 2026-12-15 (Huzaifa's noted list, 16 items): sticky header with anchor
 * links, hero + trust points, interview-screen mockup, how it works,
 * who it's for, sample feedback report, annotated transcript, answer
 * rewrite, tabbed "what's included" tour, industries/roles catalogue,
 * sample reviews, FAQ, final CTA and the Product/Company/Legal footer.
 * Existing design/palette kept; only the listed material was added.
 * Feedback, reviews and screens below are SAMPLE/demo material, clearly
 * labelled — never real reviews or real stats — until real data exists.
 * Signed-in visitors go straight to the interview.
 */
import { useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { stepHref, type StartStep } from "../lib/startStep";
import { COACH_MODES } from "../lib/interviewExtras";
import HeroTitle from "../components/HeroTitle";
import SiteFooter from "../components/SiteFooter";
import SiteHeader from "../components/SiteHeader";
import { ModeIcon } from "../components/interview/ModeCards";
import "./Landing.css";

const STEPS: Array<{ no: string; step: StartStep; title: string; text: string; screen: string[] }> = [
  {
    no: "01",
    step: "upload",
    title: "Upload your CV",
    text: "PDF or Word. MockMate reads your skills and projects so the questions are about you.",
    screen: ["CV uploaded", "Skills found: React · TypeScript · SQL"],
  },
  {
    no: "02",
    step: "talk",
    title: "Talk to Sara",
    text: "Speak or type, in English or Urdu. Pick a mode and a job role first.",
    screen: ["Sara: Tell me about your final-year project.", "You: I built a booking app…"],
  },
  {
    no: "03",
    step: "next",
    title: "See what to do next",
    text: "Scores, feedback on each answer, jobs that fit, the skills to learn and a CV Builder.",
    screen: ["Feedback ready", "Next skill to learn: testing"],
  },
];

const TRUST_POINTS = [
  "Questions from your own CV",
  "English, Urdu and Roman Urdu",
  "Feedback on every answer",
  "Free account — no card needed",
];

const AUDIENCES = [
  { title: "Final-year students", text: "Practise before your first campus or internship interview, with questions from your own projects." },
  { title: "Fresh graduates", text: "Turn your degree and projects into clear, confident answers an interviewer can follow." },
  { title: "Job switchers", text: "Rehearse the new role out loud and find the gaps before the real panel does." },
  { title: "English learners", text: "Build speaking confidence step by step, with Sara replying in the language you use." },
];

const SCORE_BARS = [
  { label: "Structure", value: 72 },
  { label: "Evidence", value: 58 },
  { label: "Delivery", value: 81 },
];

const TRANSCRIPT_TAGS = [
  { text: "I worked on a group project and it went well.", tag: "No result" },
  { text: "Um, we used React and, like, some APIs.", tag: "Filler words" },
  { text: "We finished it before the deadline.", tag: "No number" },
];

const TABS = [
  {
    id: "interview",
    label: "Live interview",
    title: "A live interview with Sara",
    text: "Voice and chat together, follow-up questions from your CV, in English or Urdu.",
    screen: ["Sara is listening…", "Question 3 of 8 · 04:32"],
  },
  {
    id: "feedback",
    label: "Feedback",
    title: "Feedback on every answer",
    text: "What was good, what to improve, and a better line to say next time.",
    screen: ["Overall 70 (sample)", "Structure 72 · Evidence 58 · Delivery 81"],
  },
  {
    id: "english",
    label: "English check",
    title: "English check",
    text: "Wrong tense or weak words from your own answers, each with the corrected line.",
    screen: ["“I have went” → “I went”", "“very good” → “reliable”"],
  },
  {
    id: "jobs",
    label: "Jobs & skill gap",
    title: "Jobs and skill gap",
    text: "Roles that fit your CV and the skills to learn next, in order.",
    screen: ["Fits your CV: Frontend Intern", "Learn next: testing basics"],
  },
  {
    id: "cv",
    label: "CV Builder",
    title: "CV Builder",
    text: "Filled from your CV, with photo and four clean styles, as a PDF.",
    screen: ["Your name · Frontend Developer", "Skills · Projects · Education"],
  },
];

const ROLE_CATEGORIES: Array<{ name: string; roles: string }> = [
  { name: "Software & IT", roles: "Frontend, backend, full-stack, QA, support" },
  { name: "Data & AI", roles: "Data analyst, ML intern, BI associate" },
  { name: "Business & Marketing", roles: "Sales, digital marketing, operations" },
  { name: "Finance & Accounting", roles: "Accounts assistant, audit trainee, banking" },
  { name: "Education", roles: "Teacher, tutor, academic coordinator" },
  { name: "Healthcare", roles: "Nurse, lab technician, clinic assistant" },
  { name: "Engineering", roles: "Civil, electrical, mechanical trainee roles" },
  { name: "Customer Support", roles: "Support agent, call-centre, client success" },
];

const SAMPLE_REVIEWS = [
  { who: "Sample — final-year student", stars: 5, text: "Sara asked about my own project, so the practice felt like the real thing." },
  { who: "Sample — fresh graduate", stars: 4, text: "The answer rewrite showed me exactly how to say the same thing better." },
  { who: "Sample — job switcher", stars: 5, text: "Practising out loud in Urdu first made the English answers much easier." },
];

const FAQS = [
  { q: "What is MockMate AI?", a: "A mock interview practice platform. You upload your CV, Sara (the AI interviewer) asks questions from it by voice and chat, and you get feedback, job matches, a skill gap and a CV Builder at the end." },
  { q: "Do I need a CV to start?", a: "Yes — a PDF or Word CV. MockMate reads your skills and projects so the questions are about you. You can also build a CV first with the CV Builder." },
  { q: "Which languages can I answer in?", a: "English, Urdu or Roman Urdu. Sara replies in the same language you use." },
  { q: "What are the interview modes?", a: "Coach mode (easy words, with hints), Real interview + English check (no hints), Learn to speak (step by step) and Friend chat / English practice (relaxed, no scores)." },
  { q: "How long does one interview take?", a: "About 15 minutes for a full practice run, including your feedback at the end." },
  { q: "What feedback do I get?", a: "Scores, feedback on each answer, an English check in real-interview mode, jobs that fit your CV and the skills to learn next." },
  { q: "Is my CV kept private?", a: "Your CV stays in your account and is used to prepare your interview questions. See the Privacy page in the footer for details." },
  { q: "Does it cost anything?", a: "You can create a free account and start practising — no card needed." },
];

function Stars({ n }: { n: number }) {
  return (
    <span className="mm-lp-stars" role="img" aria-label={`${n} out of 5 stars`}>
      {"★".repeat(n)}
      <span className="mm-lp-stars-off">{"★".repeat(5 - n)}</span>
    </span>
  );
}

export default function Landing() {
  const { user, loading } = useAuth();
  const [tab, setTab] = useState(TABS[0].id);
  if (!loading && user) return <Navigate to="/profile" replace />;
  const activeTab = TABS.find((t) => t.id === tab) ?? TABS[0];
  return (
    <div className="li-root mm-landing">
      <SiteHeader landing />
      <main className="mm-lp-hero">
        <div className="mm-lp-hero-text">
          <p className="mm-hero-eyebrow">
            <b>LIVE</b> Interview coaching, on demand
          </p>
          <HeroTitle />
          <p className="li-sub">Practise with Sara, an AI interview coach who listens, asks follow-ups and shows you what to improve.</p>
          <div className="mm-actions">
            <Link to="/register" className="li-pill" style={{ textDecoration: "none", marginTop: 0 }}>
              <span className="li-pill-dot" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 12h14" />
                  <path d="m13 6 6 6-6 6" />
                </svg>
              </span>
              Get Started
            </Link>
            <a href="#how" className="mm-pill-outline mm-cv-builder-btn">
              See how it works
            </a>
          </div>
          <ul className="mm-lp-trust">
            {TRUST_POINTS.map((t) => (
              <li key={t}>
                <span aria-hidden="true">✓</span> {t}
              </li>
            ))}
          </ul>
        </div>
        {/* Sample interview-screen mockup (demo material, not a screenshot). */}
        <figure className="mm-device" aria-label="Sample MockMate interview screen">
          <div className="mm-device-bar" aria-hidden="true">
            <span />
            <span />
            <span />
            <em>MockMate AI · Live interview (sample screen)</em>
          </div>
          <div className="mm-lp-mock">
            <div className="mm-lp-mock-head">
              <span className="mm-lp-mock-avatar" aria-hidden="true">S</span>
              <div>
                <strong>Sara</strong>
                <small>AI interviewer · listening</small>
              </div>
              <span className="mm-lp-mock-timer">04:32</span>
            </div>
            <div className="mm-lp-mock-progress" aria-label="Question 3 of 8">
              <span style={{ width: "38%" }} />
            </div>
            <p className="mm-lp-mock-q">Question 3 of 8</p>
            <div className="mm-lp-mock-chat">
              <p className="is-sara"><b>Sara:</b> Tell me about a project where you fixed a hard bug.</p>
              <p className="is-you"><b>You:</b> In my booking app, the calendar showed the wrong day, so I traced it to a timezone bug and fixed it.</p>
            </div>
            <div className="mm-lp-chips" aria-label="Sample live chips">
              <span>Pace · 132 wpm</span>
              <span>Fillers · 2</span>
              <span>STAR · add the result</span>
            </div>
          </div>
        </figure>
      </main>

      <section className="mm-section" aria-labelledby="mm-steps-title" id="how">
        <div className="mm-section-head">
          <p className="mm-kicker">How it works</p>
          <h2 id="mm-steps-title">
            Three steps. <span className="mm-grad-text">One real practice run.</span>
          </h2>
        </div>
        <div className="mm-steps3">
          {STEPS.map((s) => (
            <Link key={s.no} to={stepHref(s.step, !!user)} className="mm-tile mm-tile-link" aria-label={`Step ${Number(s.no)}: ${s.title}`}>
              <span className="mm-tile-icon mm-step-no">{s.no}</span>
              <h3>{s.title}</h3>
              <p>{s.text}</p>
              <span className="mm-lp-mini-screen" aria-hidden="true">
                {s.screen.map((line) => (
                  <span key={line}>{line}</span>
                ))}
              </span>
            </Link>
          ))}
        </div>
      </section>

      <section className="mm-section" aria-labelledby="mm-who-title" id="who">
        <div className="mm-section-head">
          <p className="mm-kicker">Who it's for</p>
          <h2 id="mm-who-title">Made for your next step</h2>
        </div>
        <div className="mm-lp-modes">
          {AUDIENCES.map((a) => (
            <article className="mm-tile mm-lp-mode" key={a.title}>
              <h3>{a.title}</h3>
              <p>{a.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="mm-section" aria-labelledby="mm-modes-title">
        <div className="mm-section-head">
          <p className="mm-kicker">Four ways to practise</p>
          <h2 id="mm-modes-title">Pick the mode that fits today</h2>
        </div>
        <div className="mm-lp-modes">
          {COACH_MODES.map((m) => (
            <article className="mm-tile mm-lp-mode" key={m.id} data-default={m.id === "coach" ? "yes" : "no"}>
              <span className="mm-mode-icon">
                <ModeIcon id={m.id} />
              </span>
              <h3>{m.short}</h3>
              <p>{m.hint}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="mm-section" aria-labelledby="mm-feedback-title" id="feedback">
        <div className="mm-section-head">
          <p className="mm-kicker">Feedback</p>
          <h2 id="mm-feedback-title">See exactly what to improve</h2>
          <p className="mm-lp-sample-note">Sample report — demo data, shown so you can see the format.</p>
        </div>
        <div className="mm-lp-feedback">
          <article className="mm-tile mm-lp-report" aria-label="Sample feedback report">
            <p className="mm-lp-report-overall">
              <strong>70</strong>
              <span>Overall score (sample)</span>
            </p>
            {SCORE_BARS.map((b) => (
              <div className="mm-lp-bar-row" key={b.label}>
                <span>{b.label}</span>
                <span className="mm-lp-bar" aria-hidden="true">
                  <span style={{ width: `${b.value}%` }} />
                </span>
                <b>{b.value}</b>
              </div>
            ))}
            <p className="mm-lp-report-tip">One fix for next time: end every answer with the result.</p>
          </article>
          <article className="mm-tile" aria-label="Sample annotated transcript">
            <h3>Annotated transcript <span className="mm-lp-sample-tag">Sample</span></h3>
            <ul className="mm-lp-transcript">
              {TRANSCRIPT_TAGS.map((t) => (
                <li key={t.text}>
                  <span>“{t.text}”</span>
                  <span className="mm-lp-tag">{t.tag}</span>
                </li>
              ))}
            </ul>
          </article>
        </div>
        <div className="mm-lp-rewrite" aria-label="Sample answer rewrite, before and after">
          <article className="mm-tile">
            <h3>Before <span className="mm-lp-sample-tag">Sample</span></h3>
            <p>“I worked on a group project and it went well. We used React and finished before the deadline.”</p>
          </article>
          <span className="mm-lp-rewrite-arrow" aria-hidden="true">→</span>
          <article className="mm-tile">
            <h3>After — Sara's rewrite</h3>
            <p>“In a team of four, I built the booking screens in React. We shipped two days early, and bookings rose in our class demo.”</p>
          </article>
        </div>
      </section>

      <section className="mm-section" aria-labelledby="mm-included-title" id="included">
        <div className="mm-section-head">
          <p className="mm-kicker">What's included</p>
          <h2 id="mm-included-title">Everything after one interview</h2>
        </div>
        <div className="mm-lp-tabs" role="tablist" aria-label="What's included">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={tab === t.id ? "mm-lp-tab is-on" : "mm-lp-tab"}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <article className="mm-tile mm-lp-tab-panel" role="tabpanel" aria-label={activeTab.title}>
          <div>
            <h3>{activeTab.title}</h3>
            <p>{activeTab.text}</p>
          </div>
          <span className="mm-lp-mini-screen" aria-hidden="true">
            {activeTab.screen.map((line) => (
              <span key={line}>{line}</span>
            ))}
          </span>
        </article>
      </section>

      <section className="mm-section" aria-labelledby="mm-roles-title" id="roles">
        <div className="mm-section-head">
          <p className="mm-kicker">Industries &amp; roles</p>
          <h2 id="mm-roles-title">Practise for your field</h2>
        </div>
        <ol className="mm-lp-roles">
          {ROLE_CATEGORIES.map((c, i) => (
            <li key={c.name}>
              <span className="mm-lp-role-no">{String(i + 1).padStart(2, "0")}</span>
              <div>
                <strong>{c.name}</strong>
                <span>{c.roles}</span>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="mm-section" aria-labelledby="mm-reviews-title" id="reviews">
        <div className="mm-section-head">
          <p className="mm-kicker">Reviews</p>
          <h2 id="mm-reviews-title">What practice feels like</h2>
          <p className="mm-lp-sample-note">
            Sample reviews — temporary demo material, not real user reviews yet. They will be replaced with real ones.
          </p>
        </div>
        <div className="mm-lp-review-summary">
          <Stars n={5} />
          <span>Sample rating summary (demo)</span>
        </div>
        <div className="mm-lp-reviews">
          {SAMPLE_REVIEWS.map((r) => (
            <article className="mm-tile" key={r.who}>
              <Stars n={r.stars} />
              <p>“{r.text}”</p>
              <p className="mm-lp-review-who">{r.who}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="mm-section" aria-labelledby="mm-faq-title" id="faq">
        <div className="mm-section-head">
          <p className="mm-kicker">FAQ</p>
          <h2 id="mm-faq-title">Common questions</h2>
        </div>
        <div className="mm-lp-faq">
          {FAQS.map((f) => (
            <details key={f.q}>
              <summary>{f.q}</summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="mm-lp-cta" aria-labelledby="mm-cta-title">
        <h2 id="mm-cta-title">Ready for your next interview?</h2>
        <p>Upload your CV and talk to Sara. It takes about 15 minutes.</p>
        <Link to="/register" className="li-pill" style={{ textDecoration: "none" }}>
          Get Started
        </Link>
      </section>
      <SiteFooter />
    </div>
  );
}
