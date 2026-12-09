/**
 * Password + profile API — POST /api/v1/auth/forgot-password |
 * /reset-password | /change-password, PATCH /api/v1/auth/profile,
 * DELETE /api/v1/auth/account (Task 05, H-5).
 *
 * Forgot/reset flow: a 32-byte random token is emailed as a link; only
 * its SHA-256 hash is stored (server/lib/email.ts), it expires after
 * 1 hour, and it is single-use (deleted after a successful reset).
 * Resetting or changing a password bumps users.tokenVersion, so every
 * other session is logged out immediately (H-1 revocation).
 *
 * Email rules: when SMTP is unconfigured (local demo), forgot-password
 * prints the reset link in the server terminal and replies
 * { message, emailConfigured: false } — never a fake "email sent".
 * Forgot-password always returns
 * the same generic message whether or not the account exists, so it
 * cannot be used to probe for accounts (M-B11).
 */
import { ANSWER_UPLOAD_ROOT, deleteUserClips } from "../lib/answerAudio.js";
import { Router } from "express";
import { and, eq } from "drizzle-orm";
import { db } from "../../drizzle/db.js";
import { auditLogs, passwordResetTokens, users } from "../../drizzle/schema.js";
import { hashPassword, verifyPassword } from "../lib/password.js";
import {
  RESET_TOKEN_TTL_MS,
  generateEmailToken,
  hashToken,
  isEmailConfigured,
  isTokenExpired,
  printLinkInTerminal,
  sendMail,
} from "../lib/email.js";
import {
  SESSION_COOKIE,
  bumpTokenVersion,
  sessionCookieClearOptions,
  sessionCookieOptions,
  signSession,
} from "../lib/auth.js";
import {
  normalizeEmail,
  validateEmail,
  validateName,
  validatePassword,
} from "../lib/validation.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { authLimiter } from "../lib/rateLimit.js";
import { appBaseUrl, toPublicUser } from "./auth.js";

const router = Router();

/**
 * Forgot-password reply when SMTP is not set (local demo). Same text for
 * every email address, so it never tells whether an account exists.
 */
export const FORGOT_NO_SMTP_MESSAGE =
  "Email is not set up on this computer — if an account uses that email, the reset link was printed in the server terminal (local demo).";

router.post(
  "/forgot-password",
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
    // No email server (local demo): the link is printed in the server
    // terminal instead of emailed, and the reply says so. The reply is
    // the SAME for an existing account and a made-up one (no probing).
    const emailOn = isEmailConfigured();
    const email = normalizeEmail(req.body.email as string);
    const rows = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    const user = rows[0] ?? null;
    if (user) {
      // One live reset token per user: a new request voids the old link.
      await db
        .delete(passwordResetTokens)
        .where(
          and(
            eq(passwordResetTokens.userId, user.id),
            eq(passwordResetTokens.purpose, "password_reset")
          )
        );
      const { token, tokenHash } = generateEmailToken();
      await db.insert(passwordResetTokens).values({
        userId: user.id,
        tokenHash,
        purpose: "password_reset",
        expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS),
      });
      const link = `${appBaseUrl(req)}/reset-password?token=${token}`;
      if (!emailOn) {
        printLinkInTerminal("reset", user.email, link);
      } else {
        try {
          await sendMail(
            user.email,
            "Reset your MockMate AI password",
            `Hi ${user.name},\n\nSomeone requested a password reset for your MockMate AI account. Open this link to choose a new password (it expires in 1 hour, and can only be used once):\n\n${link}\n\nIf you did not request this, you can ignore this email — your password is unchanged.\n`
          );
        } catch {
          // A failed send must not change the neutral response (and must
          // not reveal that the account exists via a different status).
        }
      }
    } else if (!emailOn) {
      // Terminal only — the HTTP reply below stays identical.
      console.log(`[email] SMTP not set — forgot-password for ${email}: no account uses this email, nothing printed.`);
    }
    if (!emailOn) {
      res.status(200).json({
        message: FORGOT_NO_SMTP_MESSAGE,
        emailConfigured: false,
      });
      return;
    }
    res.status(200).json({
      message:
        "If an account exists for that email, a password reset link has been sent.",
    });
  })
);

router.post(
  "/reset-password",
  asyncHandler(async (req, res) => {
    const token = req.body?.token;
    if (typeof token !== "string" || token.length === 0) {
      res.status(400).json({ error: "A reset token is required." });
      return;
    }
    const passwordError = validatePassword(req.body?.password);
    if (passwordError) {
      res.status(400).json({ error: passwordError });
      return;
    }
    const rows = await db
      .select()
      .from(passwordResetTokens)
      .where(
        and(
          eq(passwordResetTokens.tokenHash, hashToken(token)),
          eq(passwordResetTokens.purpose, "password_reset")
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
        error: "This reset link is invalid or has expired. Request a new one.",
      });
      return;
    }
    const passwordHash = await hashPassword(req.body.password as string);
    // Bump FIRST: the new tokenVersion invalidates every existing
    // session (including any session an attacker holds), then the new
    // hash is stored. Either write failing aborts the reset.
    await bumpTokenVersion(record.userId);
    await db
      .update(users)
      .set({ passwordHash })
      .where(eq(users.id, record.userId));
    await db
      .delete(passwordResetTokens)
      .where(eq(passwordResetTokens.id, record.id));
    res.status(200).json({
      message:
        "Your password has been reset. You can now sign in with your new password.",
    });
  })
);

router.post(
  "/change-password",
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const currentPassword = req.body?.currentPassword;
    if (typeof currentPassword !== "string" || currentPassword.length === 0) {
      res.status(400).json({ error: "Current password is required." });
      return;
    }
    const passwordError = validatePassword(req.body?.newPassword);
    if (passwordError) {
      res.status(400).json({ error: passwordError });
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
    const currentOk = await verifyPassword(
      currentPassword,
      user.passwordHash
    );
    if (!currentOk) {
      // 400, not 401 (fix 2026-11-29): the session is still valid. A 401
      // makes the client think the session expired and log the user out
      // of the Settings page just for a typo.
      res
        .status(400)
        .json({ error: "Current password is incorrect.", code: "WRONG_PASSWORD" });
      return;
    }
    const passwordHash = await hashPassword(req.body.newPassword as string);
    // Bump tokenVersion: every OTHER session is logged out immediately.
    // This session survives — it is re-issued below with the new version.
    const nextVersion = await bumpTokenVersion(user.id);
    await db
      .update(users)
      .set({ passwordHash })
      .where(eq(users.id, user.id));
    const token = await signSession({
      userId: user.id,
      role: user.role,
      tokenVersion: nextVersion,
    });
    res.cookie(SESSION_COOKIE, token, sessionCookieOptions());
    res.status(200).json({ user: toPublicUser(user) });
  })
);

router.patch(
  "/profile",
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const nameError = validateName(req.body?.name);
    if (nameError) {
      res.status(400).json({ error: nameError });
      return;
    }
    const name = (req.body.name as string).trim();
    await db
      .update(users)
      .set({ name })
      .where(eq(users.id, req.user.id));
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

router.delete(
  "/account",
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const password = req.body?.password;
    if (typeof password !== "string" || password.length === 0) {
      res
        .status(400)
        .json({ error: "Your password is required to delete your account." });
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
    const passwordOk = await verifyPassword(password, user.passwordHash);
    if (!passwordOk) {
      // 400, not 401 — same reason as change-password above.
      res
        .status(400)
        .json({ error: "Password is incorrect.", code: "WRONG_PASSWORD" });
      return;
    }
    // Audit + delete in one transaction: the deletion is always
    // recorded (actor = the user, target = their own id, email kept in
    // metadata — the audit row's actorUserId becomes NULL on the delete
    // via ON DELETE SET NULL, which is why the email is in metadata).
    // Child rows (CVs, interviews, chats, …) disappear with the user
    // through the ON DELETE CASCADE foreign keys in drizzle/schema.ts.
    await db.transaction(async (tx) => {
      await tx.insert(auditLogs).values({
        actorUserId: user.id,
        action: "account.deleted",
        targetType: "user",
        targetId: String(user.id),
        metadata: { email: user.email, selfDeleted: true },
      });
      await tx.delete(users).where(eq(users.id, user.id));
    });
    // His recorded voice answers live on disk, not in the DB: remove them too.
    await deleteUserClips(ANSWER_UPLOAD_ROOT, user.id).catch((err) =>
      console.error("[account] could not delete recorded answers:", err instanceof Error ? err.message : err)
    );
    res.clearCookie(SESSION_COOKIE, sessionCookieClearOptions());
    res.status(200).json({ ok: true });
  })
);

export default router;
