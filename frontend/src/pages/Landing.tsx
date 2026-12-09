/**
 * Public landing page (/) — what a visitor sees before signing in.
 *
 * Redesign 2026-11-29 (Huzaifa: "real website" look, no floating cut-out
 * hands): hero text on the left and a REAL screenshot of the MockMate
 * interview screen in a simple browser frame on the right; then "how it
 * works" (3 clickable steps), the 4 interview modes, a short features
 * grid and a call-to-action band before the footer. No fake reviews or
 * user counts. Signed-in visitors go straight to the interview.
 */
import { Link, Navigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { cvBuilderHref, stepHref, type StartStep } from "../lib/startStep";
import { COACH_MODES } from "../lib/interviewExtras";
import HeroTitle from "../components/HeroTitle";
import SiteFooter from "../components/SiteFooter";
import SiteHeader from "../components/SiteHeader";
import { ModeIcon } from "../components/interview/ModeCards";
import interviewShot from "../assets/brand/interview-screen.webp";
import "./Landing.css";

const STEPS: Array<{ no: string; step: StartStep; title: string; text: string }> = [
  {
    no: "01",
    step: "upload",
    title: "Upload your CV",
    text: "PDF or Word. MockMate reads your skills and projects so the questions are about you.",
  },
  {
    no: "02",
    step: "talk",
    title: "Talk to Sara",
    text: "Speak or type, in English or Urdu. Pick a mode and a job role first.",
  },
  {
    no: "03",
    step: "next",
    title: "See what to do next",
    text: "Scores, feedback on each answer, jobs that fit, the skills to learn and a CV Builder.",
  },
];

/** Short, honest feature list (everything here exists in the app). */
const FEATURES: Array<{ title: string; text: string }> = [
  { title: "Questions from your CV", text: "Sara asks about your own projects, skills and studies." },
  { title: "English and Urdu", text: "Answer in English, Urdu or Roman Urdu — Sara replies the same way." },
  { title: "Feedback on every answer", text: "What was good, what to improve, and a better line to say." },
  { title: "English check", text: "Wrong tense or weak words from your own answers, with the fix." },
  { title: "Jobs and skill gap", text: "Roles that fit your CV and the skills to learn next." },
  { title: "CV Builder", text: "Filled from your CV, with photo and four clean styles, as a PDF." },
];

export default function Landing() {
  const { user, loading } = useAuth();
  if (!loading && user) return <Navigate to="/live-interview" replace />;
  return (
    <div className="li-root mm-landing">
      <SiteHeader />
      <main className="mm-lp-hero">
        <div className="mm-lp-hero-text">
          <p className="mm-hero-eyebrow">
            <b>LIVE</b> Mock interviews from your CV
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
              Get started
            </Link>
            <Link to={cvBuilderHref(!!user)} className="mm-pill-outline mm-cv-builder-btn">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6" /><path d="M8 13h8M8 17h5" />
              </svg>
              CV Builder
            </Link>
          </div>
        </div>
        {/* A real screenshot of the interview screen, in a browser frame. */}
        <figure className="mm-device" aria-label="The MockMate interview screen">
          <div className="mm-device-bar" aria-hidden="true">
            <span />
            <span />
            <span />
            <em>localhost:3100/live-interview</em>
          </div>
          <img
            src={interviewShot}
            width={1100}
            height={688}
            alt="MockMate interview screen: chat with Sara on the left, session, live tip, CV skills and quick phrases on the right"
            decoding="async"
          />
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
            </Link>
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

      <section className="mm-section" aria-labelledby="mm-features-title">
        <div className="mm-section-head">
          <p className="mm-kicker">What you get</p>
          <h2 id="mm-features-title">Everything after one interview</h2>
        </div>
        <div className="mm-lp-features">
          {FEATURES.map((f) => (
            <div className="mm-lp-feature" key={f.title}>
              <h3>{f.title}</h3>
              <p>{f.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mm-lp-cta" aria-labelledby="mm-cta-title">
        <h2 id="mm-cta-title">Ready for your next interview?</h2>
        <p>Upload your CV and talk to Sara. It takes about 15 minutes.</p>
        <Link to="/register" className="li-pill" style={{ textDecoration: "none" }}>
          Start practising
        </Link>
      </section>
      <SiteFooter />
    </div>
  );
}
