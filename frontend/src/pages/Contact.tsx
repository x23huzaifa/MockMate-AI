/**
 * Contact page (2026-11-21 redesign: same clean card + inline errors as
 * Login / Register). Logic unchanged: POST /api/v1/contact via the
 * shared api() helper (Task 05 M-B18).
 */
import { useState } from "react";
import type { FormEvent } from "react";
import { api } from "../lib/api";
import PublicPage from "../components/PublicPage";
import TextField from "../components/TextField";

export default function Contact() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [sending, setSending] = useState(false);

  function validate(): Record<string, string> {
    const e: Record<string, string> = {};
    if (name.trim().length < 2) e.name = "Please enter your name.";
    else if (name.trim().length > 120)
      e.name = "Name must be at most 120 characters.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))
      e.email = "Please enter a valid email address.";
    if (message.trim().length === 0) e.message = "Please write a message.";
    else if (message.trim().length > 2000)
      e.message = "Message must be at most 2000 characters.";
    return e;
  }

  async function handleSubmit(ev: FormEvent) {
    ev.preventDefault();
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length > 0) return;
    setSending(true);
    setServerError(null);
    try {
      // Task 05 (M-B18): the shared api() helper — no raw fetch.
      await api<{ ok: true }>("/api/v1/contact", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          message: message.trim(),
        }),
      });
      setSent(true);
      setName("");
      setEmail("");
      setMessage("");
      setErrors({});
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Send failed.");
    } finally {
      setSending(false);
    }
  }

  return (
    <PublicPage center>
      <div className="mm-card">
        <h1>Contact</h1>
        <p className="mm-card-sub">Questions, feedback or a bug report — every message is read.</p>

        {sent && (
          <div role="status" className="mm-alert mm-alert-ok">
            Message sent. Thank you — you&apos;ll get a reply at the email you gave.
          </div>
        )}
        {serverError && (
          <div role="alert" className="mm-alert mm-alert-error">
            {serverError}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate>
          <TextField id="contact-name" label="Name" autoComplete="name" maxLength={120} value={name} onChange={setName} error={errors.name} />
          <TextField id="contact-email" label="Email" type="email" autoComplete="email" value={email} onChange={setEmail} error={errors.email} />
          <TextField id="contact-message" label="Message" multiline maxLength={2000} value={message} onChange={setMessage} error={errors.message} />
          <div className="mm-counter">{message.length}/2000</div>
          <button type="submit" className="mm-btn" disabled={sending}>
            {sending && <span className="mm-spinner" aria-hidden="true" />}
            {sending ? "Sending…" : "Send message"}
          </button>
        </form>
      </div>
    </PublicPage>
  );
}
