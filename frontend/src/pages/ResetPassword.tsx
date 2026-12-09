/**
 * Password reset page (Task 05, H-5).
 *
 * The link emailed by forgot-password lands here as
 * /reset-password?token=…. The new password is POSTed with the token to
 * /api/v1/auth/reset-password; success links to /login. The token is
 * single-use and expires after 1 hour — an invalid or expired link
 * shows the server's error and a link to request a new one.
 */
import { useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { api } from "../lib/api";
import { readQueryParam } from "../lib/query";
import PublicNav from "../components/PublicNav";
import { useTheme } from "./theme";

/**
 * Client-side checks mirror the server rules (server/lib/validation.ts:
 * ≥ 8 chars, ≤ 72 UTF-8 bytes — bcrypt truncates past 72) plus the
 * confirmation match. Pure — no DOM, no network — unit-tested in
 * ResetPassword.test.ts.
 */
export function validateResetPassword(
  password: string,
  confirm: string
): string | null {
  if (password.length < 8) {
    return "Password must be at least 8 characters long.";
  }
  if (new TextEncoder().encode(password).length > 72) {
    return "Password must be at most 72 bytes long.";
  }
  if (password !== confirm) {
    return "Passwords do not match.";
  }
  return null;
}

export default function ResetPassword() {
  const { styles } = useTheme();
  const t = styles.tokens;
  const { search } = useLocation();
  const token = readQueryParam(search, "token");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const validationError = validateResetPassword(password, confirm);
    if (validationError) {
      setError(validationError);
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const data = await api<{ message: string }>(
        "/api/v1/auth/reset-password",
        {
          method: "POST",
          body: JSON.stringify({ token, password }),
        }
      );
      setSuccess(data.message);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Password reset failed."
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
        <h1 style={titleStyle}>Choose a new password</h1>
        <p style={subtitleStyle}>
          Enter a new password for your account.
        </p>
        {!token ? (
          <>
            <div role="alert" style={errorBox}>
              A reset token is required.
            </div>
            <p style={footerText}>
              Request a new reset link from the{" "}
              <Link to="/forgot-password" style={linkStyle}>
                forgot-password page
              </Link>
              .
            </p>
          </>
        ) : success ? (
          <>
            <div role="status" style={successBox}>
              {success}
            </div>
            <p style={footerText}>
              <Link to="/login" style={linkStyle}>
                Sign in
              </Link>{" "}
              with your new password.
            </p>
          </>
        ) : (
          <form onSubmit={onSubmit} noValidate>
            <label style={labelStyle} htmlFor="reset-password">
              New password
            </label>
            <input
              id="reset-password"
              style={styles.input}
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={busy}
            />
            <label style={labelStyle} htmlFor="reset-password-confirm">
              Confirm new password
            </label>
            <input
              id="reset-password-confirm"
              style={styles.input}
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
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
              {busy ? "Resetting password…" : "Reset password"}
            </button>
          </form>
        )}
      </main>
    </div>
  );
}
