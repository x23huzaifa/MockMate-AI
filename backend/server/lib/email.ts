/**
 * Transactional email (Task 05, H-5) — generic SMTP via nodemailer.
 *
 * Provider-agnostic: any SMTP server works (Gmail, Outlook, Mailgun, a
 * local relay, …). The server operator picks the provider and sets
 * SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS / SMTP_FROM in .env;
 * this module never hard-codes a provider.
 *
 * Fail-open is forbidden here: when SMTP is unconfigured, sendMail()
 * throws EmailNotConfiguredError — the app never pretends an email was
 * sent. isEmailConfigured() is the single check for that. For the local
 * demo the forgot/resend routes then print the link in the server
 * terminal (printLinkInTerminal) and reply emailConfigured: false.
 *
 * Token helpers live here too because both token kinds (password-reset
 * and email-verification) are delivered by email: tokens are 32 random
 * bytes, and only their SHA-256 hash is ever stored (see
 * drizzle/schema.ts `password_reset_tokens.tokenHash`) — a database
 * leak alone can never be used to reset a password or verify an email.
 */
import { createHash, randomBytes } from "node:crypto";
import nodemailer, { type Transporter } from "nodemailer";
import { ENV } from "../_core/env.js";

/** Reset links live 1 hour; verification links live 24 hours. */
export const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;
export const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

/** Message returned (HTTP 503) by endpoints that need email when unset. */
export const EMAIL_NOT_CONFIGURED_MESSAGE =
  "Email is not configured on this server. Ask the administrator to set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and SMTP_FROM.";

/**
 * True only when every SMTP setting is present. A blank value counts as
 * unset (env.ts optionalSecret trims and nulls blanks) — never hand a
 * blank credential to an SMTP server.
 */
export function isEmailConfigured(): boolean {
  return (
    ENV.SMTP_HOST !== null &&
    ENV.SMTP_USER !== null &&
    ENV.SMTP_PASS !== null &&
    ENV.SMTP_FROM !== null
  );
}

/**
 * Local demo without SMTP (fix 2026-11-29): instead of failing, the
 * routes print the link in the server terminal so it can be copied
 * into the browser. Only the person running the server sees it.
 */
export function printLinkInTerminal(
  kind: "reset" | "verify",
  email: string,
  link: string
): void {
  const what = kind === "reset" ? "password reset" : "email verification";
  console.log(`[email] SMTP not set — ${what} link for ${email}: ${link}`);
}

export class EmailNotConfiguredError extends Error {
  constructor() {
    super(EMAIL_NOT_CONFIGURED_MESSAGE);
    this.name = "EmailNotConfiguredError";
  }
}

/** Lazily created so importing this module never opens a connection. */
let transporter: Transporter | null = null;

function getTransporter(): Transporter {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: ENV.SMTP_HOST ?? undefined,
      port: ENV.SMTP_PORT,
      // Port 465 is implicit TLS; every other port uses STARTTLS.
      secure: ENV.SMTP_PORT === 465,
      auth: {
        user: ENV.SMTP_USER ?? undefined,
        pass: ENV.SMTP_PASS ?? undefined,
      },
    });
  }
  return transporter;
}

/**
 * Sends a plain-text email. Throws EmailNotConfiguredError when SMTP is
 * unconfigured; any transport failure propagates to the caller (the
 * route maps it to a 503 — the user is told the email could not be
 * sent, never told it was).
 */
export async function sendMail(
  to: string,
  subject: string,
  text: string
): Promise<void> {
  if (!isEmailConfigured()) {
    throw new EmailNotConfiguredError();
  }
  await getTransporter().sendMail({
    from: ENV.SMTP_FROM ?? undefined,
    to,
    subject,
    text,
  });
}

/**
 * Generates a single-use token and its storable hash. The raw token is
 * returned ONLY to be emailed to the user; the hash is what goes into
 * the database. 32 random bytes (256 bits) — not guessable, not
 * enumerable. base64url keeps the token safe inside a query string.
 */
export function generateEmailToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashToken(token) };
}

/** SHA-256 hex of a token — the only form ever stored or compared. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** True when the expiry instant has passed (tokens expire exactly at it). */
export function isTokenExpired(
  expiresAt: Date | string,
  now: Date = new Date()
): boolean {
  return new Date(expiresAt).getTime() <= now.getTime();
}
