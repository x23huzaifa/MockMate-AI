/**
 * Settings page (/settings) for a logged-in user.
 * Two simple sections: change your password (POST /api/v1/auth/change-password)
 * and delete your account (DELETE /api/v1/auth/account, asks for the password
 * and a confirm step first, then logs out and goes to the home page).
 */
import { useState } from "react";
import type { FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import ConfirmModal from "../components/ConfirmModal";
import PasswordField from "../components/PasswordField";
import { validateResetPassword } from "./ResetPassword";
import "./Settings.css";

/**
 * Checks the change-password form before it is sent. Uses the same rules
 * as the server (8+ characters, at most 72 bytes, both new boxes match).
 * Returns an error message, or null when the form is fine.
 */
export function validateChangePassword(
  current: string,
  next: string,
  confirm: string
): string | null {
  if (current.length === 0) return "Please enter your current password.";
  const rule = validateResetPassword(next, confirm);
  if (rule) return rule;
  if (next === current) return "The new password must be different from the current one.";
  return null;
}

/** Checks the delete-account form: the password is required. */
export function validateDeletePassword(password: string): string | null {
  return password.length === 0 ? "Please enter your password to delete your account." : null;
}

/** Turns any thrown error into a short message for the page. */
function errorText(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export default function Settings() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  // Change password form.
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwOk, setPwOk] = useState<string | null>(null);

  // Delete account form.
  const [delPassword, setDelPassword] = useState("");
  const [delBusy, setDelBusy] = useState(false);
  const [delError, setDelError] = useState<string | null>(null);
  const [askConfirm, setAskConfirm] = useState(false);

  async function onChangePassword(e: FormEvent) {
    e.preventDefault();
    const problem = validateChangePassword(current, next, confirm);
    setPwOk(null);
    if (problem) {
      setPwError(problem);
      return;
    }
    setPwError(null);
    setPwBusy(true);
    try {
      await api<{ user: unknown }>("/api/v1/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
      });
      setCurrent("");
      setNext("");
      setConfirm("");
      setPwOk("Password changed. Other devices have been signed out.");
    } catch (err) {
      setPwError(errorText(err, "Could not change the password."));
    } finally {
      setPwBusy(false);
    }
  }

  function onAskDelete(e: FormEvent) {
    e.preventDefault();
    const problem = validateDeletePassword(delPassword);
    if (problem) {
      setDelError(problem);
      return;
    }
    setDelError(null);
    setAskConfirm(true);
  }

  async function onDeleteConfirmed() {
    setAskConfirm(false);
    setDelBusy(true);
    try {
      await api<{ ok: true }>("/api/v1/auth/account", {
        method: "DELETE",
        body: JSON.stringify({ password: delPassword }),
      });
      // The server already cleared the cookie; this clears the app state.
      await logout().catch(() => undefined);
      navigate("/", { replace: true });
    } catch (err) {
      setDelError(errorText(err, "Could not delete the account."));
      setDelBusy(false);
    }
  }

  return (
    <div className="mm-settings">
      <h1 className="mm-settings-title">Settings</h1>
      {user && <p className="mm-settings-sub">Signed in as {user.email}</p>}

      <section className="mm-card mm-settings-card" aria-labelledby="settings-password">
        <h2 id="settings-password">Change password</h2>
        {pwError && (
          <div role="alert" className="mm-alert mm-alert-error">
            {pwError}
          </div>
        )}
        {pwOk && (
          <div role="status" className="mm-alert mm-alert-ok">
            {pwOk}
          </div>
        )}
        <form onSubmit={onChangePassword} noValidate>
          <PasswordField
            id="settings-current"
            label="Current password"
            autoComplete="current-password"
            value={current}
            onChange={setCurrent}
            disabled={pwBusy}
          />
          <PasswordField
            id="settings-new"
            label="New password"
            autoComplete="new-password"
            value={next}
            onChange={setNext}
            disabled={pwBusy}
            hint="At least 8 characters."
          />
          <PasswordField
            id="settings-confirm"
            label="Confirm new password"
            autoComplete="new-password"
            value={confirm}
            onChange={setConfirm}
            disabled={pwBusy}
          />
          <button type="submit" className="mm-btn" disabled={pwBusy}>
            {pwBusy && <span className="mm-spinner" aria-hidden="true" />}
            {pwBusy ? "Saving…" : "Change password"}
          </button>
        </form>
      </section>

      <section className="mm-card mm-settings-card mm-settings-danger" aria-labelledby="settings-delete">
        <h2 id="settings-delete">Delete account</h2>
        <p className="mm-settings-text">
          This removes your account and the data saved with it (CVs, interviews, results). It cannot be undone.
        </p>
        {delError && (
          <div role="alert" className="mm-alert mm-alert-error">
            {delError}
          </div>
        )}
        <form onSubmit={onAskDelete} noValidate>
          <PasswordField
            id="settings-delete-password"
            label="Your password"
            autoComplete="current-password"
            value={delPassword}
            onChange={setDelPassword}
            disabled={delBusy}
          />
          <button type="submit" className="mm-btn mm-settings-delete-btn" disabled={delBusy}>
            {delBusy && <span className="mm-spinner" aria-hidden="true" />}
            {delBusy ? "Deleting…" : "Delete my account"}
          </button>
        </form>
      </section>

      <ConfirmModal
        open={askConfirm}
        title="Delete your account?"
        message="Your account and all your data will be deleted for good. This cannot be undone."
        confirmLabel="Yes, delete"
        cancelLabel="Cancel"
        onConfirm={() => void onDeleteConfirmed()}
        onCancel={() => setAskConfirm(false)}
      />
    </div>
  );
}
