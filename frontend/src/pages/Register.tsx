/**
 * Registration page (2026-11-21 redesign: same centred card as Login,
 * show/hide password, inline field errors, spinner on the button).
 *
 * Auth logic is unchanged:
 * - client checks mirror the server rules (name 2–80 chars, valid
 *   email, password ≥ 8 chars); server errors are shown verbatim;
 * - Task 05 (H-5): registering does NOT sign the user in. The server
 *   answers 201 { message } — "Check your email to verify your account."
 *   with SMTP, or "Your account is ready — you can sign in now." without
 *   it (E-10 auto-verify) — and the page shows that message.
 */
import { useState } from "react";
import type { FormEvent } from "react";
import { Link, Navigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { BrandMark, Wordmark } from "../components/BrandLogo";
import PasswordField from "../components/PasswordField";
import PublicPage from "../components/PublicPage";
import TextField from "../components/TextField";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type FieldErrors = { name?: string; email?: string; password?: string };

/** Client-side checks before calling the server. */
function validate(name: string, email: string, password: string): FieldErrors {
  const errors: FieldErrors = {};
  const trimmed = name.trim();
  if (trimmed.length < 2) errors.name = "Name must be at least 2 characters long.";
  else if (trimmed.length > 80) errors.name = "Name must be at most 80 characters long.";
  if (!EMAIL_RE.test(email.trim())) errors.email = "Please enter a valid email address.";
  if (password.length < 8) errors.password = "Password must be at least 8 characters long.";
  return errors;
}

export default function Register() {
  const { user, register } = useAuth();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/live-interview" replace />;

  /** Create the account and show the server's message (no auto sign-in). */
  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const errors = validate(name, email, password);
    setFieldErrors(errors);
    if (errors.name || errors.email || errors.password) return;
    setError(null);
    setBusy(true);
    try {
      const message = await register(name.trim(), email.trim(), password);
      setSuccess(message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <PublicPage center>
      <div className="mm-card">
        <div className="mm-card-logo">
          <BrandMark size={56} />
          <Wordmark withAi={false} />
        </div>
        <h1>Create your account</h1>
        <p className="mm-card-sub">Upload your CV and start a live interview.</p>

        {success ? (
          <>
            <div role="status" className="mm-alert mm-alert-ok">
              {success}
            </div>
            <Link to="/login" className="mm-btn" style={{ textDecoration: "none" }}>
              Go to log in
            </Link>
          </>
        ) : (
          <>
            {error && (
              <div role="alert" className="mm-alert mm-alert-error">
                {error}
              </div>
            )}
            <form onSubmit={onSubmit} noValidate>
              <TextField
                id="register-name"
                label="Full name"
                autoComplete="name"
                value={name}
                onChange={setName}
                disabled={busy}
                error={fieldErrors.name}
              />
              <TextField
                id="register-email"
                label="Email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={setEmail}
                disabled={busy}
                error={fieldErrors.email}
              />
              <PasswordField
                id="register-password"
                label="Password"
                autoComplete="new-password"
                value={password}
                onChange={setPassword}
                disabled={busy}
                error={fieldErrors.password}
                hint="At least 8 characters."
              />
              <button type="submit" className="mm-btn" disabled={busy}>
                {busy && <span className="mm-spinner" aria-hidden="true" />}
                {busy ? "Creating account…" : "Create account"}
              </button>
            </form>
            <div className="mm-card-links" style={{ justifyContent: "center" }}>
              <span>
                Already have an account?{" "}
                <Link to="/login" className="mm-text-link">
                  Log in
                </Link>
              </span>
            </div>
          </>
        )}
      </div>
    </PublicPage>
  );
}
