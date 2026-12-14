/**
 * Features page (2026-11-21 rework). Lists ONLY what really works in the
 * stripped-down app — upload CV, live voice interview from the CV,
 * English + Urdu understanding, the end results (Jobs, Skill gap,
 * CV Builder) and light / dark mode. The hidden modules (job profiles,
 * progress, history, language settings, chat, skills agent, resume
 * tailoring, English practice) are not advertised any more.
 */
import { Link } from "react-router-dom";
import type { ReactNode } from "react";
import PublicPage from "../components/PublicPage";

/** One feature tile: an icon, a title and one honest sentence. */
function Tile({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="mm-tile">
      <span className="mm-tile-icon" aria-hidden="true">
        {icon}
      </span>
      <h2>{title}</h2>
      <p>{children}</p>
    </div>
  );
}

/** 20px line icon wrapper (inherits the text colour). */
function Icon({ d }: { d: string }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

export default function Features() {
  return (
    <PublicPage>
      <p className="mm-kicker">Features</p>
      <h1 className="mm-h1">What MockMate does</h1>
      <p className="mm-lead">One simple flow: upload your CV, talk to the interviewer, see your results. Nothing else to set up.</p>
      <div className="mm-grid">
        <Tile icon={<Icon d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M12 18v-6M9 15l3-3 3 3" />} title="CV upload">
          Upload a PDF or Word CV once. Your skills, education and experience are read automatically and kept for your next interview.
        </Tile>
        <Tile icon={<Icon d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM19 11a7 7 0 0 1-14 0M12 18v3" />} title="Live voice interview from your CV">
          The AI interviewer (Google Gemini) greets you and asks questions about your own CV. Just talk — your answer is sent after a short pause and the reply is spoken back. No submit button.
        </Tile>
        <Tile icon={<Icon d="M4 5h9M8.5 3v2M6 5c0 4 3 7 6 8M11 5c0 4-3 7-7 8M14 21l4-9 4 9M15.5 18h5" />} title="English + Urdu understanding">
          Answer in English, Urdu or a mix — the interviewer understands both and keeps the interview in English by default.
        </Tile>
        <Tile icon={<Icon d="M4 20V10M10 20V4M16 20v-7M22 20H2" />} title="End results">
          When the call ends you get three icons: job matches from your skills, a skill-gap list, and the CV Builder to improve your CV.
        </Tile>
        <Tile icon={<Icon d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8Z" />} title="Light and dark mode">
          A clean white theme and a soft dark-grey theme — switch any time from the icon in the header.
        </Tile>
      </div>
      <p className="mm-note">Voice needs Chrome or Edge with a microphone. Without a Gemini key the app runs in a clearly-labelled template mode.</p>
      <div className="mm-actions">
        <Link to="/register" className="mm-pill-sm">Get started</Link>
        <Link to="/how-it-works" className="mm-pill-outline">How it works</Link>
      </div>
    </PublicPage>
  );
}
