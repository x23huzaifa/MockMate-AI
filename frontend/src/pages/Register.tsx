/**
 * Registration page (2026-11-21 redesign: same centred card as Login,
 * show/hide password, inline field errors, spinner on the button).
 *
 * Auth logic is unchanged:
 * - client checks mirror the server rules (first + last name combined
 *   2–80 chars, valid email, password ≥ 8 chars, confirm password must
 *   match); server errors are shown verbatim. The backend still stores
 *   one `name`, so first and last name are joined before registering;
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

type FieldErrors = {
  firstName?: string;
  lastName?: string;
  email?: string;
  password?: string;
  confirmPassword?: string;
};

/** Client-side checks before calling the server. */
function validate(
  firstName: string,
  lastName: string,
  email: string,
  password: string,
  confirmPassword: string
): FieldErrors {
  const errors: FieldErrors = {};
  const first = firstName.trim();
  const last = lastName.trim();
  if (!first) errors.firstName = "Please enter your first name.";
  if (!last) errors.lastName = "Please enter your last name.";
  const fullName = `${first} ${last}`.trim();
  if (first && last && fullName.length > 80) {
    errors.lastName = "Name must be at most 80 characters long.";
  }
  if (!EMAIL_RE.test(email.trim())) errors.email = "Please enter a valid email address.";
  if (password.length < 8) errors.password = "Password must be at least 8 characters long.";
  if (!confirmPassword) errors.confirmPassword = "Please confirm your password.";
  else if (confirmPassword !== password) {
    errors.confirmPassword = "Passwords do not match.";
  }
  return errors;
}

export default function Register() {
  const { user, register } = useAuth();
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/live-interview" replace />;

  /** Create the account and show the server's message (no auto sign-in). */
  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const errors = validate(firstName, lastName, email, password, confirmPassword);
    setFieldErrors(errors);
    if (
      errors.firstName ||
      errors.lastName ||
      errors.email ||
      errors.password ||
      errors.confirmPassword
    ) {
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const fullName = `${firstName.trim()} ${lastName.trim()}`;
      const message = await register(fullName, email.trim(), password);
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
                id="register-first-name"
                label="First name"
                autoComplete="given-name"
                value={firstName}
                onChange={setFirstName}
                disabled={busy}
                error={fieldErrors.firstName}
              />
              <TextField
                id="register-last-name"
                label="Last name"
                autoComplete="family-name"
                value={lastName}
                onChange={setLastName}
                disabled={busy}
                error={fieldErrors.lastName}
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
              <PasswordField
                id="register-confirm-password"
                label="Confirm password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={setConfirmPassword}
                disabled={busy}
                error={fieldErrors.confirmPassword}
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
