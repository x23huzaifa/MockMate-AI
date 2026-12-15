/**
 * Auth API — POST /api/v1/auth/register | /login | /logout, GET /me.
 *
 * Response shapes: success → { user } (201 on register, 200 otherwise) or
 * { ok: true }; errors → { error: "<message>" } with the correct status.
 * Login failures always return the generic "Invalid email or password."
 * so responses never reveal whether an email is registered (no enumeration).
 */
import { Router } from "express";
import { and, eq } from "drizzle-orm";
import { db } from "../../drizzle/db.js";
import { passwordResetTokens, users } from "../../drizzle/schema.js";
import { hashPassword, verifyDummyPassword, verifyPassword } from "../lib/password.js";
import {
  VERIFY_TOKEN_TTL_MS,
  generateEmailToken,
  hashToken,
  isEmailConfigured,
  printLinkInTerminal,
  isTokenExpired,
  sendMail,
} from "../lib/email.js";
import {
  SESSION_COOKIE,
  sessionCookieClearOptions,
  sessionCookieOptions,
  signSession,
} from "../lib/auth.js";
import {
  normalizeEmail,
  validateEmail,
  validateLoginInput,
  validateRegisterInput,
} from "../lib/validation.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { authIdentifierLimiter, authLimiter, registerLimiter } from "../lib/rateLimit.js";

const router = Router();

type PublicUser = {
  id: number;
  name: string;
  firstName: string;
  lastName: string;
  email: string;
  role: string;
  /** Task 05 (H-5): derived from users.emailVerifiedAt — never a timestamp. */
  emailVerified: boolean;
  /** Account creation date (ISO) — shown as "Member since" on /profile. */
  createdAt: string;
};

export function toPublicUser(row: typeof users.$inferSelect): PublicUser {
  return {
    id: row.id,
    name: row.name,
    firstName: row.firstName ?? "",
    lastName: row.lastName ?? "",
    email: row.email,
    role: row.role,
    emailVerified: row.emailVerifiedAt !== null,
    createdAt: (row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt)).toISOString(),
  };
}

/**
 * Task 05 (H-5): the one message registration ever returns — for a fresh
 * account AND for an already-registered email (M-B11: the response must
 * never reveal whether the email has an account). The account is NOT
 * signed in here: a fresh registration is unverified until the emailed
 * link is clicked, and login is blocked until then.
 *
 * E-10 (option a): when SMTP is unconfigured, REGISTER_MESSAGE is
 * replaced by REGISTER_AUTO_VERIFIED_MESSAGE (see below) — the
 * account is auto-verified at registration because no verification
 * email could ever be sent.
 */
export const REGISTER_MESSAGE =
  "Check your email to verify your account.";

/**
 * E-10 (option a): registration's reply when SMTP is unconfigured.
 * No verification email can be sent, so the account is auto-verified
 * at registration and is immediately usable — this message says so
 * honestly instead of telling the user to check an inbox that will
 * never receive anything. Used for fresh AND already-registered
 * emails alike (same M-B11 neutrality as REGISTER_MESSAGE).
 */
export const REGISTER_AUTO_VERIFIED_MESSAGE =
  "Your account is ready — you can sign in now.";

/**
 * Base URL for emailed links (verify email, reset password).
 *
 * Comes from APP_URL in .env, NEVER from the request's Host header: a
 * forged Host would otherwise put an attacker's site into a real reset
 * email and leak the token when the victim clicks it. Unset → the local
 * demo address http://localhost:<PORT>.
 */
export function appBaseUrl(
  _req?: unknown,
  env: NodeJS.ProcessEnv = process.env
): string {
  const raw = (env.APP_URL ?? "").trim().replace(/\/+$/, "");
  if (raw) {
    try {
      const u = new URL(raw);
      if (u.protocol === "http:" || u.protocol === "https:") return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, "")}`;
    } catch {
      /* fall through to the local default */
    }
  }
  const port = (env.PORT ?? "").trim() || "3100";
  return `http://localhost:${port}`;
}

/**
 * Issues a fresh email-verification token for the user (deleting any
 * older ones for that purpose) and emails the link. When SMTP is
 * unconfigured (local demo) the link is printed in the server terminal
 * instead — the caller already decided the user-facing response, and a
 * missing mail server must never turn registration into an error.
 */
async function sendVerificationEmail(
  req: { protocol?: string; get?: (h: string) => string | undefined },
  user: { id: number; email: string; name: string }
): Promise<void> {
  await db
    .delete(passwordResetTokens)
    .where(
      and(
        eq(passwordResetTokens.userId, user.id),
        eq(passwordResetTokens.purpose, "email_verification")
      )
    );
  const { token, tokenHash } = generateEmailToken();
  await db.insert(passwordResetTokens).values({
    userId: user.id,
    tokenHash,
    purpose: "email_verification",
    expiresAt: new Date(Date.now() + VERIFY_TOKEN_TTL_MS),
  });
  const link = `${appBaseUrl(req)}/verify-email?token=${token}`;
  if (!isEmailConfigured()) {
    printLinkInTerminal("verify", user.email, link);
    return;
  }
  await sendMail(
    user.email,
    "Verify your MockMate AI account",
    `Hi ${user.name},\n\nThanks for creating a MockMate AI account. Please verify your email address by opening this link (it expires in 24 hours):\n\n${link}\n\nIf you did not create this account, you can ignore this email.\n`
  );
}

function isDuplicateEntryError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code: unknown }).code === "ER_DUP_ENTRY"
  );
}

router.post(
  "/register",
  asyncHandler(async (req, res) => {
    // Validation FIRST (Task 08, M-B10): malformed input is rejected with
    // 400 and consumes no limiter quota — junk requests must not burn the
    // brute-force budget of a real IP.
    const validationError = validateRegisterInput(req.body);
    if (validationError) {
      res.status(400).json({ error: validationError });
      return;
    }
    // Brute-force guard: 10 attempts / 15 min / IP (in-memory, single-instance).
    // Task 05 (M-B10): register has its OWN bucket (registerLimiter) —
    // login and register used to share authLimiter, so registrations
    // from one NAT/proxy IP locked out every login behind it (and vice
    // versa). Recording still happens only after validation passes.
    const ip = req.ip ?? "unknown";
    if (registerLimiter.isLimited(ip)) {
      res.set(
        "Retry-After",
        String(registerLimiter.retryAfterSeconds(ip))
      );
      res
        .status(429)
        .json({ error: "Too many attempts. Please try again later." });
      return;
    }
    registerLimiter.record(ip);
    // Signup sends firstName + lastName (stored separately in the DB);
    // legacy clients sending one `name` are split on the first space.
    const rawFirst =
      typeof req.body.firstName === "string" ? req.body.firstName.trim() : "";
    const rawLast =
      typeof req.body.lastName === "string" ? req.body.lastName.trim() : "";
    const legacyName =
      typeof req.body.name === "string" ? req.body.name.trim() : "";
    const firstName = rawFirst || legacyName.split(/\s+/)[0] || "";
    const lastName =
      rawLast || legacyName.slice(firstName.length).trim();
    const name = `${firstName} ${lastName}`.trim();
    const email = normalizeEmail(req.body.email as string);
    const password = req.body.password as string;

    // E-10 (option a): when SMTP is unconfigured, no verification email
    // can ever be sent, so an unverified account could never log in
    // (the SMTP trap). The account is auto-verified at registration
    // instead, and the reply says so honestly. When SMTP IS configured
    // this is false and the flow below is exactly today's: unverified
    // account + verification email + REGISTER_MESSAGE.
    const autoVerifyEmail = !isEmailConfigured();
    const registerMessage = autoVerifyEmail
      ? REGISTER_AUTO_VERIFIED_MESSAGE
      : REGISTER_MESSAGE;

    const existing = await db
      .select({ id: users.id, email: users.email, name: users.name })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    if (existing.length > 0) {
      // Task 05 (M-B11): neutral response — identical status, shape and
      // message to a fresh registration, so the endpoint never reveals
      // whether the email has an account. The only difference is
      // invisible to the caller: if email is configured, the existing
      // user gets a security notice (someone tried to register with
      // their address); otherwise nothing is sent at all.
      const found = existing[0];
      // Fix 2026-11-29 (QA timing leak): a new email took ~650 ms (bcrypt)
      // and an existing one ~6 ms, so the time gave the answer away. Do the
      // same bcrypt work here and throw the result away.
      await hashPassword(password);
      if (found && isEmailConfigured()) {
        try {
          await sendMail(
            found.email,
            "Someone tried to register with your email — MockMate AI",
            `Hi ${found.name},\n\nSomeone tried to create a MockMate AI account with your email address. If that was you, you already have an account — sign in instead (or reset your password if you forgot it).\n\nIf it was not you, you can ignore this email; no new account was created.\n`
          );
        } catch {
          // A failed notice email must not change the neutral response.
        }
      }
      res.status(201).json({ message: registerMessage });
      return;
    }

    const passwordHash = await hashPassword(password);

    // Task 08 (C-3): registration NEVER grants the admin role. The old
    // ADMIN_EMAIL bootstrap (anyone registering with that email became
    // admin instantly) is removed. Admins are created only out-of-band
    // via `pnpm seed:admin` — see README "Becoming admin".
    const role = "user";

    try {
      await db.insert(users).values({
        name,
        firstName,
        lastName,
        email,
        passwordHash,
        role,
        // E-10 (option a): auto-verify at registration when SMTP is
        // unconfigured (see above). When SMTP is configured this
        // spread is empty and emailVerifiedAt stays null, as today.
        ...(autoVerifyEmail ? { emailVerifiedAt: new Date() } : {}),
      });
    } catch (err) {
      // Race-safe backstop: the UNIQUE constraint is the source of truth.
      // Same neutral response as above — a concurrent duplicate must
      // not leak through a 409 either.
      if (isDuplicateEntryError(err)) {
        res.status(201).json({ message: registerMessage });
        return;
      }
      throw err;
    }

    const rows = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    const created = rows[0];
    if (!created) {
      res.status(500).json({ error: "Internal server error." });
      return;
    }

    // Task 05 (H-5): the account is UNVERIFIED until the emailed link
    // is clicked — unless it was auto-verified above (E-10). No session
    // cookie is issued here: login is blocked for unverified accounts,
    // so signing in at registration would bypass the gate. When SMTP
    // is configured, the verification email goes out now; when it is
    // not, there is nothing to send and no token to create, so the
    // email step is skipped entirely.
    if (!autoVerifyEmail) {
      try {
        await sendVerificationEmail(req, created);
      } catch {
        // A failed verification email must not fail registration itself.
      }
    }
    res.status(201).json({ message: registerMessage });
  })
);

router.post(
  "/login",
  asyncHandler(async (req, res) => {
    // Task 08 (M-B10): validation FIRST — malformed input is rejected
    // with 400 and consumes no limiter quota.
    const validationError = validateLoginInput(req.body);
    if (validationError) {
      res.status(400).json({ error: validationError });
      return;
    }
    const email = normalizeEmail(req.body.email as string);
    const password = req.body.password as string;

    // Two brute-force buckets, both checked before any password work:
    // per-IP (10 / 15 min) and per normalized email identifier
    // (20 / 15 min). The identifier key is normalized, so changing email
    // capitalization cannot dodge the limit. Either bucket full → the
    // same generic 429; the response never reveals whether the email
    // exists or which bucket tripped.
    const ip = req.ip ?? "unknown";
    const idKey = `login:${email}`;
    const ipLimited = authLimiter.isLimited(ip);
    const idLimited = authIdentifierLimiter.isLimited(idKey);
    if (ipLimited || idLimited) {
      const retryAfter = Math.max(
        authLimiter.retryAfterSeconds(ip),
        authIdentifierLimiter.retryAfterSeconds(idKey)
      );
      res.set("Retry-After", String(retryAfter));
      res
        .status(429)
        .json({ error: "Too many attempts. Please try again later." });
      return;
    }

    const rows = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    const user = rows[0] ?? null;
    let passwordOk = false;
    if (user) {
      passwordOk = await verifyPassword(password, user.passwordHash);
    } else {
      // Task 05 (L-1): timing oracle. An unknown email must cost the
      // same time as a real password check, otherwise response time
      // reveals whether the email is registered. Run a dummy
      // bcrypt.compare against a fixed cost-12 hash and discard the
      // result — the 401 below is identical either way.
      await verifyDummyPassword(password);
    }
    if (!user || !passwordOk) {
      // Only a VALID, failed login consumes quota — successes never do,
      // so a successful login is never penalized for earlier mistakes.
      authLimiter.record(ip);
      authIdentifierLimiter.record(idKey);
      res.status(401).json({ error: "Invalid email or password." });
      return;
    }

    // Success clears the identifier's failed-attempt bucket, so a user
    // who finally remembers their password is not locked out by their
    // own earlier failed attempts.
    authIdentifierLimiter.clear(idKey);

    // Task 05 (H-5): a correct password is not enough — the account
    // must be verified. 403 (not 401) so the client can tell "wrong
    // password" apart from "verify your email first" and offer a
    // resend. Pre-verification accounts are grandfathered by migration
    // 0012 (emailVerifiedAt backfilled), so this only bites accounts
    // created after verification shipped.
    if (user.emailVerifiedAt === null) {
      res.status(403).json({
        error:
          "Please verify your email address before signing in. Check your inbox for the verification link, or request a new one.",
        code: "EMAIL_NOT_VERIFIED",
      });
      return;
    }

    const token = await signSession({
      userId: user.id,
      role: user.role,
      tokenVersion: user.tokenVersion,
    });
    res.cookie(SESSION_COOKIE, token, sessionCookieOptions());
    res.status(200).json({ user: toPublicUser(user) });
  })
);

router.post("/logout", (_req, res) => {
  // Task 08 (M-B7): clear with the same attributes the cookie was set
  // with (httpOnly, sameSite, secure, path) — otherwise the production
  // cookie can survive logout.
  res.clearCookie(SESSION_COOKIE, sessionCookieClearOptions());
  res.status(200).json({ ok: true });
});

/**
 * Task 05 (H-5): verifies an email address from the link sent at
 * registration (or by resend-verification). The token is single-use
 * (deleted after a successful verify) and expires after 24 hours.
 * Needs no SMTP — the email was already sent — so there is no 503
 * path here. An unknown, expired or already-used token is the same
 * generic 400: the response never says which of the three it was.
 */
router.post(
  "/verify-email",
  asyncHandler(async (req, res) => {
    const token = req.body?.token;
    if (typeof token !== "string" || token.length === 0) {
      res
        .status(400)
        .json({ error: "A verification token is required." });
      return;
    }
    const rows = await db
      .select()
      .from(passwordResetTokens)
      .where(
        and(
          eq(passwordResetTokens.tokenHash, hashToken(token)),
          eq(passwordResetTokens.purpose, "email_verification")
        )
      )
      .limit(1);
    const record = rows[0] ?? null;
    if (!record || isTokenExpired(record.expiresAt)) {
      // Consume a stale token so it cannot be replayed later.
      if (record) {
        await db
          .delete(passwordResetTokens)
          .where(eq(passwordResetTokens.id, record.id));
      }
      res.status(400).json({
        error: "This verification link is invalid or has expired. Request a new one.",
      });
      return;
    }
    await db
      .update(users)
      .set({ emailVerifiedAt: new Date() })
      .where(eq(users.id, record.userId));
    await db
      .delete(passwordResetTokens)
      .where(eq(passwordResetTokens.id, record.id));
    res.status(200).json({
      message: "Your email address is verified. You can now sign in.",
    });
  })
);

/**
 * E-10 (option a): the one message resend-verification ever returns on
 * success. It is deliberately conditional ("If an unverified account
 * exists…") so the same body is honest for an unknown email, an
 * unverified account, AND an already-verified account — the endpoint
 * never reveals which of the three it was. Defined once so the two
 * success returns below cannot drift apart.
 */
const RESEND_VERIFICATION_MESSAGE =
  "If an unverified account exists for that email, a new verification link has been sent.";

/** Resend reply when SMTP is not set (local demo) — same for every address. */
export const RESEND_NO_SMTP_MESSAGE =
  "Email is not set up on this computer — if an unverified account uses that email, the verification link was printed in the server terminal (local demo).";

/**
 * Task 05 (H-5): re-sends the verification email. The response is
 * always the same generic success — whether the account exists, is
 * already verified, or never existed — so the endpoint cannot be used
 * to probe for accounts (same M-B11 rule as register). A new link is
 * sent only for an existing, still-unverified account; without SMTP
 * the link is printed in the server terminal instead (local demo).
 *
 * E-10 (option a): an already-verified account needs no email at all,
 * so it is answered BEFORE the SMTP check — otherwise a verified user
 * on a server without SMTP got the confusing 503 "Email is not
 * configured" for a link they never needed.
 */
router.post(
  "/resend-verification",
  asyncHandler(async (req, res) => {
    const emailError = validateEmail(req.body?.email);
    if (emailError) {
      res.status(400).json({ error: emailError });
      return;
    }
    const ip = req.ip ?? "unknown";
    if (authLimiter.isLimited(ip)) {
      res.set("Retry-After", String(authLimiter.retryAfterSeconds(ip)));
      res
        .status(429)
        .json({ error: "Too many attempts. Please try again later." });
      return;
    }
    authLimiter.record(ip);
    const email = normalizeEmail(req.body.email as string);
    const rows = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    const user = rows[0] ?? null;
    // Fix 2026-11-29: without SMTP (local demo) the link is printed in
    // the server terminal, and EVERY address — unknown, verified or
    // unverified — gets the same 200 { message, emailConfigured: false }.
    if (!isEmailConfigured()) {
      if (user && user.emailVerifiedAt === null) {
        await sendVerificationEmail(req, user);
      } else {
        console.log(`[email] SMTP not set — resend-verification for ${email}: no unverified account, nothing printed.`);
      }
      res.status(200).json({
        message: RESEND_NO_SMTP_MESSAGE,
        emailConfigured: false,
      });
      return;
    }
    if (user && user.emailVerifiedAt !== null) {
      // Already verified: no email is needed or sent. Same neutral
      // body as every other success — no probing.
      res.status(200).json({ message: RESEND_VERIFICATION_MESSAGE });
      return;
    }
    if (user) {
      try {
        await sendVerificationEmail(req, user);
      } catch {
        // A failed send must not change the neutral response.
      }
    }
    res.status(200).json({ message: RESEND_VERIFICATION_MESSAGE });
  })
);

router.get(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const rows = await db
      .select()
      .from(users)
      .where(eq(users.id, req.user.id))
      .limit(1);
    const user = rows[0] ?? null;
    if (!user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    res.status(200).json({ user: toPublicUser(user) });
  })
);

export default router;
