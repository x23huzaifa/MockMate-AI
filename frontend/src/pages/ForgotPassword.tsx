/**
 * Forgot-password page (Task 05, H-5).
 *
 * The user enters an email; the page POSTs /api/v1/auth/forgot-password
 * and always shows the server's generic success message ("If an account
 * exists for that email, a password reset link has been sent.") — the
 * response never reveals whether the email is registered, and neither
 * does this page. When the server has no SMTP settings (local demo) it
 * replies emailConfigured: false and this page says the link was printed
 * in the server terminal (fix 2026-11-29).
 */
import { useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import {
  EMAIL_NOT_SET_NO_ACCOUNT_TEXT,
  EMAIL_NOT_SET_TEXT,
  emailNotSet,
} from "../lib/emailSetup";
import PublicNav from "../components/PublicNav";
import { useTheme } from "./theme";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function ForgotPassword() {
  const { styles } = useTheme();
  const t = styles.tokens;
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [noEmail, setNoEmail] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!EMAIL_RE.test(email.trim())) {
      setError("Please enter a valid email address.");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      // The server answers the same generic message for a registered
      // and an unregistered email — show it verbatim, never probe.
      const data = await api<{ message: string; emailConfigured?: boolean }>(
        "/api/v1/auth/forgot-password",
        {
          method: "POST",
          body: JSON.stringify({ email: email.trim() }),
        }
      );
      setNoEmail(emailNotSet(data));
      setSuccess(data.message);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not request a password reset."
      );
    } finally {
      setBusy(false);
    }
  }

  const cardStyle: CSSProperties = {
    ...styles.card,
    maxWidth: 440,
    margin: "10vh auto",
    padding: "2.5rem",
  };
  const titleStyle: CSSProperties = {
    margin: "0 0 0.4rem",
    fontSize: "1.6rem",
  };
  const subtitleStyle: CSSProperties = {
    margin: "0 0 1.5rem",
    color: t.textSecondary,
  };
  const labelStyle: CSSProperties = {
    display: "block",
    fontSize: "0.85rem",
    fontWeight: 600,
    margin: "0.9rem 0 0.3rem",
  };
  const buttonStyle: CSSProperties = {
    ...styles.buttonPrimary,
    width: "100%",
    marginTop: "1.25rem",
    padding: "0.7rem",
  };
  const buttonDisabledStyle: CSSProperties = {
    ...buttonStyle,
    background: t.textSecondary,
    cursor: "not-allowed",
  };
  const errorBox: CSSProperties = {
    marginTop: "1rem",
    padding: "0.7rem 0.9rem",
    borderRadius: 8,
    border: `1px solid ${t.danger}`,
    color: t.danger,
    fontSize: "0.9rem",
  };
  const successBox: CSSProperties = {
    marginTop: "1rem",
    padding: "0.7rem 0.9rem",
    borderRadius: 8,
    border: `1px solid ${t.success}`,
    color: t.success,
    fontSize: "0.9rem",
  };
  const infoBox: CSSProperties = {
    marginTop: "1rem",
    padding: "0.7rem 0.9rem",
    borderRadius: 8,
    border: `1px solid ${t.border}`,
    color: t.text,
    fontSize: "0.9rem",
  };
  const footerText: CSSProperties = {
    marginTop: "1.25rem",
    fontSize: "0.9rem",
    color: t.textSecondary,
    textAlign: "center",
  };
  const linkStyle: CSSProperties = { color: t.link, fontWeight: 600 };

  return (
    <div style={styles.pageWrap}>
      <PublicNav />
      <main style={cardStyle}>
        <h1 style={titleStyle}>Forgot your password?</h1>
        <p style={subtitleStyle}>
          Enter your email and we will send you a link to reset your
          password.
        </p>
        {success ? (
          <>
            {noEmail ? (
              <div role="status" style={infoBox}>
                <strong>{EMAIL_NOT_SET_TEXT}</strong>
                <div style={{ marginTop: "0.4rem" }}>
                  {EMAIL_NOT_SET_NO_ACCOUNT_TEXT}
                </div>
              </div>
            ) : (
              <div role="status" style={successBox}>
                {success}
              </div>
            )}
            <p style={footerText}>
              <Link to="/login" style={linkStyle}>
                Back to sign in
              </Link>
            </p>
          </>
        ) : (
          <form onSubmit={onSubmit} noValidate>
            <label style={labelStyle} htmlFor="forgot-email">
              Email
            </label>
            <input
              id="forgot-email"
              style={styles.input}
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={busy}
            />
            {error && (
              <div role="alert" style={errorBox}>
                {error}
              </div>
            )}
            <button
              type="submit"
              style={busy ? buttonDisabledStyle : buttonStyle}
              disabled={busy}
            >
              {busy ? "Sending reset link…" : "Send reset link"}
            </button>
          </form>
        )}
        <p style={footerText}>
          Remembered your password?{" "}
          <Link to="/login" style={linkStyle}>
            Sign in
          </Link>
        </p>
      </main>
    </div>
  );
}
