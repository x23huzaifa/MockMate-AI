/**
 * Out-of-band admin provisioning (Task 08, C-3 — Option A).
 *
 * Registration NEVER grants the admin role. The ONLY way to create an
 * admin is this module, driven by the `pnpm seed:admin` CLI script,
 * run explicitly by a person with server access. It is never exposed
 * through a public API and never reachable from the client.
 *
 * The pure logic lives here (no DB, no env) so it is unit-testable with
 * fake deps; scripts/seed-admin.ts wires the real Drizzle calls.
 *
 * Guarantees:
 * - Idempotent: running it twice for the same email does not create a
 *   duplicate account. An existing admin is reported as "already-admin";
 *   an existing ordinary user is promoted (and their tokenVersion is
 *   bumped, invalidating their old tokens).
 * - No secrets leave this module: the result contains only the action,
 *   the user id, and the email — never the password or its hash, and
 *   nothing here logs either.
 */
import { normalizeEmail, validateEmail, validateName, validatePassword } from "./validation.js";

export interface SeedAdminInput {
  email: string;
  name: string;
  password: string;
}

export type SeedAdminAction = "created" | "promoted" | "already-admin";

export interface SeedAdminResult {
  action: SeedAdminAction;
  userId: number;
  email: string;
}

export interface SeedAdminUser {
  id: number;
  role: string;
  tokenVersion: number;
}

export interface SeedAdminDeps {
  findByEmail(email: string): Promise<SeedAdminUser | null>;
  createUser(input: {
    name: string;
    email: string;
    passwordHash: string;
    /** E-10 (option a): set by the caller when SMTP is unconfigured. */
    emailVerifiedAt?: Date;
  }): Promise<number>;
  promoteToAdmin(userId: number): Promise<void>;
  hashPassword(password: string): Promise<string>;
  /**
   * E-10 (option a): whether transactional email is configured on this
   * server. Injected (not read from env here) so this module stays
   * pure and unit-testable; scripts/seed-admin.ts wires the real
   * isEmailConfigured() from server/lib/email.js.
   */
  isEmailConfigured(): boolean;
}

/** Human-readable error, or null when the input is usable. */
export function validateSeedAdminInput(input: unknown): string | null {
  if (typeof input !== "object" || input === null) {
    return "Invalid admin input.";
  }
  const { email, name, password } = input as Record<string, unknown>;
  return (
    validateName(name) ??
    validateEmail(email) ??
    validatePassword(password) ??
    null
  );
}

/**
 * Create-or-promote the admin for `input.email`. The password is hashed
 * exactly once, only when a new account is created; promotion never
 * touches the existing password hash.
 */
export async function seedAdminAccount(
  deps: SeedAdminDeps,
  input: SeedAdminInput
): Promise<SeedAdminResult> {
  const validationError = validateSeedAdminInput(input);
  if (validationError) throw new Error(validationError);
  const email = normalizeEmail(input.email);
  const existing = await deps.findByEmail(email);
  if (existing) {
    if (existing.role === "admin") {
      return { action: "already-admin", userId: existing.id, email };
    }
    await deps.promoteToAdmin(existing.id);
    return { action: "promoted", userId: existing.id, email };
  }
  const passwordHash = await deps.hashPassword(input.password);
  const userId = await deps.createUser({
    name: input.name.trim(),
    email,
    passwordHash,
    // E-10 (option a): the same SMTP-trap rule as registration — when
    // no verification email can ever be sent, a freshly seeded admin
    // would otherwise be locked out by the login gate (403
    // EMAIL_NOT_VERIFIED). Mark it verified at creation instead. When
    // SMTP IS configured the account is created unverified, as today.
    ...(deps.isEmailConfigured() ? {} : { emailVerifiedAt: new Date() }),
  });
  return { action: "created", userId, email };
}
