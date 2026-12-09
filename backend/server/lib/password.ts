/**
 * Password hashing with bcryptjs (pure JS, 12 salt rounds).
 *
 * bcryptjs chosen over bcrypt: identical API, no native build step
 * (bcrypt's node-gyp postinstall fails under pnpm's ignored-builds
 * policy on Windows). Security rule: plaintext passwords are NEVER
 * logged, stored, or returned. Only hashes leave this module.
 */
import bcrypt from "bcryptjs";

/**
 * Bcrypt cost factor. Always 12 in production/development.
 *
 * Task 05 (M-B13): the BCRYPT_ROUNDS env override is honored ONLY when
 * NODE_ENV=test (vitest sets NODE_ENV=test, and vitest.setup.ts sets
 * BCRYPT_ROUNDS=4 so the suite stays fast — bcrypt-12 takes ~250 ms
 * per hash). Outside tests the override is ignored and 12 is forced,
 * so a stray BCRYPT_ROUNDS=4 in a production .env can never silently
 * weaken every stored hash. Out-of-range values (not an integer 4–15)
 * also fall back to 12.
 */
function saltRounds(): number {
  if (process.env.NODE_ENV !== "test") return 12;
  const raw = Number(process.env.BCRYPT_ROUNDS);
  if (Number.isInteger(raw) && raw >= 4 && raw <= 15) return raw;
  return 12;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, saltRounds());
}

export async function verifyPassword(
  password: string,
  hash: string
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

/**
 * Task 05 (L-1): timing-oracle shield for unknown login emails.
 *
 * A login for an email with no account must cost the same time as a
 * real password check, otherwise the response time reveals whether
 * the email is registered. This runs bcrypt.compare against a fixed
 * cost-12 dummy hash (same cost as production hashes, so the same
 * ~250 ms) and the result is ALWAYS discarded by the caller — the
 * plaintext behind the dummy hash is irrelevant and is not a secret.
 * Callers must never treat a `true` here as authentication.
 */
const DUMMY_PASSWORD_HASH =
  "$2b$12$nrr6GS9xRfJz6WWr1ZOWFe7RB3Br6LzjlDTJlFEG459zcTmWwIZlS";

export async function verifyDummyPassword(
  password: string
): Promise<boolean> {
  return bcrypt.compare(password, DUMMY_PASSWORD_HASH);
}
