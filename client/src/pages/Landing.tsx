/**
 * Public landing page (2026-11-21 redesign, user's SynapticForge
 * reference): clean white page (soft dark grey in dark mode), the
 * approved MockMate logo picture as the hero — a real human hand and a
 * robot hand face to face inside the colourful ring — then a short
 * headline, pill buttons, and a small bottom row with three honest tags.
 * Signed-in visitors go straight to the interview.
 */
import { Link, Navigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import SiteFooter from "../components/SiteFooter";
import SiteHeader from "../components/SiteHeader";
import hero960 from "../assets/brand/mockmate-hero-960.webp";
import hero1600 from "../assets/brand/mockmate-hero-1600.webp";

export default function Landing() {
  const { user, loading } = useAuth();
  if (!loading && user) return <Navigate to="/live-interview" replace />;
  return (
    <div className="li-root">
      <SiteHeader />
      <main className="li-stage mm-hero-stage">
        <figure className="mm-hero-figure">
          <img
            src={hero1600}
            srcSet={`${hero960} 960w, ${hero1600} 1600w`}
            sizes="(max-width: 1000px) 100vw, 960px"
            width={1600}
            height={1067}
            alt="MockMate logo: a human hand and a robot hand reaching toward each other inside a colourful ring"
            decoding="async"
          />
        </figure>
        <div className="li-content">
          <h1 className="li-title mm-landing-title">
            Interviews <span className="li-title-soft">that feel real</span>
          </h1>
          <div className="mm-actions" style={{ justifyContent: "center", alignItems: "center" }}>
            <Link to="/register" className="li-pill" style={{ textDecoration: "none", marginTop: 0 }}>
              <span className="li-pill-dot" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 12h14" />
                  <path d="m13 6 6 6-6 6" />
                </svg>
              </span>
              Get started
            </Link>
            <Link to="/how-it-works" className="mm-pill-outline" style={{ height: 60, padding: "0 28px", fontSize: 17 }}>
              How it works
            </Link>
          </div>
        </div>
      </main>
      <section className="mm-hero-foot">
        <div>
          <p className="mm-kicker" style={{ textTransform: "none", letterSpacing: 0 }}>
            Live voice interview
          </p>
          <p className="mm-hero-line">Upload your CV and talk. A real-feeling interviewer takes it from there.</p>
        </div>
        <div className="mm-tags">
          <Link to="/features" className="mm-pill-outline">CV upload</Link>
          <Link to="/features" className="mm-pill-outline">Voice</Link>
          <Link to="/features" className="mm-pill-outline">English + Urdu</Link>
        </div>
      </section>
      <SiteFooter />
    </div>
  );
}
