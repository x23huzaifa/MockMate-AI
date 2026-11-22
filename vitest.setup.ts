/**
 * Vitest setup — test-only environment defaults (Task 08, M-B3).
 *
 * Several suites import modules that load env.ts at import time, and
 * env.ts throws unless DATABASE_URL and JWT_SECRET are set. Before this
 * file existed, plain `pnpm test` failed out of the box: 3 suites
 * (cvBuilder, englishPractice, skillGap) failed to LOAD on the missing
 * DATABASE_URL. This file sets throwaway dummy values ONLY when the
 * variables are not already set, so:
 *
 * - plain `pnpm test` works with no .env present;
 * - CI / a developer's real test env still wins (values already set
 *   are never overwritten);
 * - production behaviour is untouched — this file runs only under
 *   vitest, and the values are dummy (no real database, no real key).
 *
 * BCRYPT_ROUNDS=4 keeps password tests fast; production never sets it
 * (12 stays). Individual test files may still override these values
 * before their dynamic imports, exactly as before.
 */
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL =
    "mysql://root:dummy@127.0.0.1:3306/mockmate_test";
}
if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = "test-secret-that-is-at-least-32-chars-long!";
}
if (!process.env.BCRYPT_ROUNDS) {
  process.env.BCRYPT_ROUNDS = "4";
}
