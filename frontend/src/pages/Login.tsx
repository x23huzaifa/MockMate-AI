/**
 * Sign-in page (2026-11-21 redesign: centred card, MockMate logo,
 * show/hide password, inline field errors, spinner on the button).
 *
 * Auth logic is unchanged:
 * - client checks mirror the server rules; server errors such as
 *   "Invalid email or password." are shown verbatim;
 * - Task 05 (H-5): an unverified account gets 403 EMAIL_NOT_VERIFIED,
 *   which shows the server message plus "Resend verification email"
 *   (POST /api/v1/auth/resend-verification). A wrong password never
 *   offers the resend.
 * - After Log out the account menu sends the user to /login?signedout=1,
 *   which shows a short "You've signed out" note.
 */
import { useState } from "react";
import type { FormEvent } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { apiErrorCode, useAuth } from "../lib/auth";
import { api } from "../lib/api";
import { safeNext } from "../lib/startStep";
import { BrandMark, Wordmark } from "../components/BrandLogo";
import PasswordField from "../components/PasswordField";
import PublicPage from "../components/PublicPage";
import TextField from "../components/TextField";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type FieldErrors = { email?: string; password?: string };

/** Client-side checks before calling the server. */
function validate(email: string, password: string): FieldErrors {
  const errors: FieldErrors = {};
  if (!EMAIL_RE.test(email.trim())) errors.email = "Please enter a valid email address.";
  if (password.length === 0) errors.password = "Password is required.";
  return errors;
}

export default function Login() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Task 05 (H-5): true only when login failed with EMAIL_NOT_VERIFIED. */
  const [unverified, setUnverified] = useState(false);
  const [resendMessage, setResendMessage] = useState<string | null>(null);
  const [resendBusy, setResendBusy] = useState(false);

  const next = safeNext(params.get("next"));
  if (user) return <Navigate to={next} replace />;
  const signedOut = params.get("signedout") === "1" && !error;

  /** Sign in, then go straight to the live interview. */
  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const errors = validate(email, password);
    setFieldErrors(errors);
    if (errors.email || errors.password) return;
    setError(null);
    setUnverified(false);
    setResendMessage(null);
    setBusy(true);
    try {
      await login(email.trim(), password);
      navigate(next, { replace: true });
    } catch (err) {
      // Offer the resend only for an unverified account.
      if (apiErrorCode(err) === "EMAIL_NOT_VERIFIED") setUnverified(true);
      setError(err instanceof Error ? err.message : "Sign-in failed.");
    } finally {
      setBusy(false);
    }
  }

  /** Re-send the verification email (server reply shown verbatim). */
  async function onResend() {
    setResendBusy(true);
    setResendMessage(null);
    try {
      const data = await api<{ message: string }>("/api/v1/auth/resend-verification", {
        method: "POST",
        body: JSON.stringify({ email: email.trim() }),
      });
      setResendMessage(data.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not resend the verification email.");
    } finally {
      setResendBusy(false);
    }
  }

  return (
    <PublicPage center>
      <div className="mm-card">
        <div className="mm-card-logo">
          <BrandMark size={56} />
          <Wordmark withAi={false} />
        </div>
        <h1>Welcome back</h1>
        <p className="mm-card-sub">Log in to start your interview.</p>

        {signedOut && (
          <div role="status" className="mm-alert mm-alert-info">
            You&apos;ve signed out.
          </div>
        )}
        {error && (
          <div role="alert" className="mm-alert mm-alert-error">
            {error}
          </div>
        )}

        <form onSubmit={onSubmit} noValidate>
          <TextField
            id="login-email"
            label="Email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={setEmail}
            disabled={busy}
            error={fieldErrors.email}
          />
          <PasswordField
            id="login-password"
            label="Password"
            autoComplete="current-password"
            value={password}
            onChange={setPassword}
            disabled={busy}
            error={fieldErrors.password}
          />
          <button type="submit" className="mm-btn" disabled={busy}>
            {busy && <span className="mm-spinner" aria-hidden="true" />}
            {busy ? "Logging in…" : "Log in"}
          </button>
        </form>

        {unverified && (
          <>
            <button
              type="button"
              className="mm-btn mm-btn-ghost"
              style={{ marginTop: 10 }}
              disabled={resendBusy}
              onClick={() => void onResend()}
            >
              {resendBusy ? "Sending verification email…" : "Resend verification email"}
            </button>
            {resendMessage && (
              <div role="status" className="mm-alert mm-alert-ok" style={{ marginTop: 12 }}>
                {resendMessage}
              </div>
            )}
          </>
        )}

        <div className="mm-card-links">
          <Link to="/forgot-password" className="mm-text-link">
            Forgot password?
          </Link>
          <span>
            New here?{" "}
            <Link to="/register" className="mm-text-link">
              Sign up
            </Link>
          </span>
        </div>
      </div>
    </PublicPage>
  );
}
