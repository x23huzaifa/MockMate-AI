/**
 * Email verification page (Task 05, H-5).
 *
 * The link emailed at registration (or by resend-verification) lands
 * here as /verify-email?token=…. On mount the token is POSTed once to
 * /api/v1/auth/verify-email; success links to /login, failure shows the
 * server's error plus a small "send a new link" box (POST
 * /api/v1/auth/resend-verification). Without SMTP (local demo) the
 * server prints the new link in its terminal and this page says so
 * (fix 2026-11-29).
 */
import { useEffect, useRef, useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { api } from "../lib/api";
import {
  EMAIL_NOT_SET_NO_ACCOUNT_TEXT,
  EMAIL_NOT_SET_TEXT,
  emailNotSet,
} from "../lib/emailSetup";
import { readQueryParam } from "../lib/query";
import PublicNav from "../components/PublicNav";
import { useTheme } from "./theme";

export default function VerifyEmail() {
  const { styles } = useTheme();
  const t = styles.tokens;
  const { search } = useLocation();
  const token = readQueryParam(search, "token");
  const [status, setStatus] = useState<"pending" | "ok" | "error">(
    "pending"
  );
  const [message, setMessage] = useState<string | null>(null);
  // StrictMode double-invokes effects in dev; the token is single-use,
  // so verify at most once per mount.
  const sentRef = useRef(false);
  // "Send a new link" box shown when the link failed.
  const [resendEmail, setResendEmail] = useState("");
  const [resendBusy, setResendBusy] = useState(false);
  const [resendNote, setResendNote] = useState<string | null>(null);
  const [resendNoEmail, setResendNoEmail] = useState(false);
  const [resendError, setResendError] = useState<string | null>(null);

  async function onResend(e: FormEvent) {
    e.preventDefault();
    if (!resendEmail.trim()) {
      setResendError("Please enter your email address.");
      return;
    }
    setResendBusy(true);
    setResendError(null);
    setResendNote(null);
    try {
      const data = await api<{ message: string; emailConfigured?: boolean }>(
        "/api/v1/auth/resend-verification",
        { method: "POST", body: JSON.stringify({ email: resendEmail.trim() }) }
      );
      setResendNoEmail(emailNotSet(data));
      setResendNote(data.message);
    } catch (err) {
      setResendError(
        err instanceof Error ? err.message : "Could not send a new link."
      );
    } finally {
      setResendBusy(false);
    }
  }

  useEffect(() => {
    if (sentRef.current) return;
    if (!token) {
      setStatus("error");
      setMessage("A verification token is required.");
      return;
    }
    sentRef.current = true;
    api<{ message: string }>("/api/v1/auth/verify-email", {
      method: "POST",
      body: JSON.stringify({ token }),
    })
      .then((data) => {
        setStatus("ok");
        setMessage(data.message);
      })
      .catch((err) => {
        setStatus("error");
        setMessage(
          err instanceof Error ? err.message : "Verification failed."
        );
      });
  }, [token]);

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
  const textStyle: CSSProperties = {
    margin: "0 0 1.5rem",
    color: t.textSecondary,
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
  const labelStyle: CSSProperties = {
    display: "block",
    fontSize: "0.85rem",
    fontWeight: 600,
    margin: "0.9rem 0 0.3rem",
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
        <h1 style={titleStyle}>Verify your email</h1>
        {status === "pending" && (
          <p style={textStyle}>Verifying your email…</p>
        )}
        {status === "ok" && message && (
          <>
            <div role="status" style={successBox}>
              {message}
            </div>
            <p style={footerText}>
              <Link to="/login" style={linkStyle}>
                Sign in
              </Link>
            </p>
          </>
        )}
        {status === "error" && message && (
          <>
            <div role="alert" style={errorBox}>
              {message}
            </div>
            <p style={footerText}>
              This link may have expired or already been used. Send
              yourself a new one below, or go to the{" "}
              <Link to="/login" style={linkStyle}>
                sign-in page
              </Link>
              .
            </p>
            {resendNote ? (
              resendNoEmail ? (
                <div role="status" style={infoBox}>
                  <strong>{EMAIL_NOT_SET_TEXT}</strong>
                  <div style={{ marginTop: "0.4rem" }}>
                    {EMAIL_NOT_SET_NO_ACCOUNT_TEXT}
                  </div>
                </div>
              ) : (
                <div role="status" style={successBox}>
                  {resendNote}
                </div>
              )
            ) : (
              <form onSubmit={onResend} noValidate style={{ marginTop: "1rem" }}>
                <label style={labelStyle} htmlFor="verify-resend-email">
                  Email
                </label>
                <input
                  id="verify-resend-email"
                  style={styles.input}
                  type="email"
                  autoComplete="email"
                  value={resendEmail}
                  onChange={(e) => setResendEmail(e.target.value)}
                  disabled={resendBusy}
                />
                {resendError && (
                  <div role="alert" style={errorBox}>
                    {resendError}
                  </div>
                )}
                <button
                  type="submit"
                  style={{ ...styles.buttonPrimary, width: "100%", marginTop: "0.9rem", padding: "0.7rem" }}
                  disabled={resendBusy}
                >
                  {resendBusy ? "Sending…" : "Send a new link"}
                </button>
              </form>
            )}
          </>
        )}
      </main>
    </div>
  );
}
