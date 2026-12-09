/**
 * Public privacy policy (/privacy). Plain-language account of what is
 * stored, what is never done, and user rights. Matches the actual
 * implementation (see server/routes/*, drizzle/schema.ts).
 *
 * Phase 8 slice 2: dark navy theme (theme.ts tokens). Content, text,
 * and links are unchanged.
 * Light/dark theme system: styles come from `useTheme()`; the dark
 * theme is the verified slice 1+2 look, unchanged.
 * Batch B: shared <PublicNav /> replaces the copy-pasted nav.
 */
import { Link } from "react-router-dom";
import Footer from "./Footer";
import PublicNav from "../components/PublicNav";
import { useTheme } from "./theme";
import type { ThemeStyles } from "./theme";

/** Style helpers below take the active theme styles (`s`) so the page
 * renders identically in dark mode and cleanly in light mode. */

const card = (s: ThemeStyles): React.CSSProperties => ({
  ...s.card,
  maxWidth: 680,
  margin: "4vh auto",
  padding: "2.5rem",
  lineHeight: 1.7,
  color: s.tokens.text,
});

const h2: React.CSSProperties = { margin: "1.75rem 0 0.5rem", fontSize: "1.2rem" };

const p = (s: ThemeStyles): React.CSSProperties => ({
  margin: "0 0 0.75rem",
  fontSize: "0.95rem",
  color: s.tokens.textSecondary,
});

const li = (s: ThemeStyles): React.CSSProperties => ({
  marginBottom: "0.4rem",
  fontSize: "0.95rem",
  color: s.tokens.textSecondary,
});

const inlineLink = (s: ThemeStyles): React.CSSProperties => ({
  color: s.tokens.link,
  fontWeight: 600,
});

export default function Privacy() {
  const { styles, tokens } = useTheme();
  return (
    <div style={styles.pageWrap}>
      <PublicNav />

      <main style={{ ...styles.container, maxWidth: 680 }}>
        <div style={card(styles)}>
          <h1 style={{ margin: "0 0 0.5rem", fontSize: "1.8rem" }}>Privacy policy</h1>
          <p style={{ margin: "0 0 0.5rem", color: tokens.textSecondary, fontSize: "0.9rem" }}>
            Last updated: October 2026. Plain language, no legalese padding.
          </p>

          <h2 style={h2}>What we store</h2>
          <ul style={{ paddingLeft: "1.2rem", margin: "0 0 0.75rem" }}>
            <li style={li(styles)}>
              <strong>Account:</strong> your name, email, and a salted password
              hash. We never store your actual password.
            </li>
            <li style={li(styles)}>
              <strong>CVs:</strong> uploaded files plus the extracted fields
              you review and correct. Files live in private server storage,
              never served publicly.
            </li>
            <li style={li(styles)}>
              <strong>Interviews:</strong> your job profiles, sessions,
              questions, answers (stored verbatim), and evaluations.
            </li>
            <li style={li(styles)}>
              <strong>Settings:</strong> your four language preferences.
            </li>
            <li style={li(styles)}>
              <strong>Support messages:</strong> anything you send via the
              contact form.
            </li>
          </ul>

          <h2 style={h2}>What we never do</h2>
          <p style={p(styles)}>
            We never sell your data, never show you ads, and never share your
            CVs, answers, or reports with third parties. There is no tracking
            beyond what's needed to run your account.
          </p>

          <h2 style={h2}>Cookies</h2>
          <p style={p(styles)}>
            One cookie: a session token (httpOnly, SameSite) that keeps you
            signed in. It expires automatically and is cleared on logout. No
            advertising or analytics cookies.
          </p>

          <h2 style={h2}>Who can see your data</h2>
          <p style={p(styles)}>
            Only you, through your signed-in account. Administrators can see
            account and session <em>metadata</em> (for support and safety) but
            do <strong>not</strong> get access to your answer transcripts or CV
            contents by default, and every admin action is written to an audit
            log.
          </p>

          <h2 style={h2}>Your rights</h2>
          <p style={p(styles)}>
            You can correct your CV data and profile information at any time
            from inside the app. To delete your account and all associated
            data, send a request via the{" "}
            <Link to="/contact" style={inlineLink(styles)}>
              contact form
            </Link>{" "}
            from your registered email address.
          </p>

          <h2 style={h2}>Changes</h2>
          <p style={p(styles)}>
            If this policy changes materially, the "last updated" date above
            will change and significant changes will be noted on the sign-in
            page.
          </p>
        </div>
      </main>

      <Footer />
    </div>
  );
}
