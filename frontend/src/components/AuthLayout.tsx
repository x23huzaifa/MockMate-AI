/**
 * Shared split-screen frame for the Login and Register pages
 * (2026-12-18, Huzaifa's request): form on the left, MockMate poster
 * panel on the right, inside one large rounded card — the same layout
 * on both pages. Only the design changed; the existing email +
 * password system, fields and behaviour are untouched (no email-code,
 * OTP or social login).
 *
 * The poster uses MockMate's own branding, colours and honest copy.
 * The interview visual is a labelled sample mockup, not a screenshot,
 * and there are no invented user counts or reviews.
 */
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { BrandMark, Wordmark } from "./BrandLogo";
import PublicPage from "./PublicPage";
import "./AuthLayout.css";

export default function AuthLayout({
  heading,
  children,
}: {
  heading: string;
  children: ReactNode;
}) {
  return (
    <PublicPage center>
      <div className="mm-auth-card">
        <section className="mm-auth-form" aria-label={heading}>
          <div className="mm-auth-logo">
            <BrandMark size={40} />
            <Wordmark withAi={false} />
          </div>
          <h1>{heading}</h1>
          {children}
          <p className="mm-auth-legal">
            By continuing, you agree with our{" "}
            <Link to="/terms">Terms of service</Link> and{" "}
            <Link to="/privacy">Privacy policy</Link>.
          </p>
          <p className="mm-auth-help">
            Need help signing in? <Link to="/contact">Contact us</Link>.
          </p>
        </section>

        <aside className="mm-auth-poster" aria-label="About MockMate AI">
          <p className="mm-auth-eyebrow">MockMate AI</p>
          <h2>
            Practise the interview
            <span>before the real one.</span>
          </h2>
          <p className="mm-auth-poster-sub">
            Upload your CV and talk to Sara, your AI interviewer — by voice
            or chat, in English or Urdu.
          </p>

          {/* Sample interview-screen mockup (demo material). */}
          <div className="mm-auth-mock" aria-label="Sample interview screen">
            <div className="mm-auth-mock-head">
              <span className="mm-auth-mock-avatar" aria-hidden="true">
                S
              </span>
              <div>
                <strong>Sara</strong>
                <small>AI interviewer · Sample</small>
              </div>
              <span className="mm-auth-mock-timer">04:32</span>
            </div>
            <div className="mm-auth-mock-progress" aria-hidden="true">
              <span style={{ width: "38%" }} />
            </div>
            <p className="mm-auth-mock-q">Question 3 of 8</p>
            <div className="mm-auth-mock-chat">
              <p className="is-sara">
                <b>Sara:</b> Tell me about a project where you fixed a hard
                bug.
              </p>
              <p className="is-you">
                <b>You:</b> In my final-year project, I traced it to…
              </p>
            </div>
            <div className="mm-auth-chips" aria-label="Sample live feedback">
              <span>Structure</span>
              <span>Evidence</span>
              <span>Delivery</span>
            </div>
          </div>

          <div className="mm-auth-poster-foot">
            <span>Any role, any language</span>
            <span aria-hidden="true">·</span>
            <span>Feedback on every answer</span>
          </div>
        </aside>
      </div>
    </PublicPage>
  );
}
