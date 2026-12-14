/**
 * Pure input validators for the auth endpoints.
 *
 * No DB access, no env access — deliberately unit-testable in isolation.
 * Each validator returns a human-readable error message, or null when valid.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function validateName(name: unknown): string | null {
  if (typeof name !== "string" || name.trim().length < 2) {
    return "Name must be at least 2 characters long.";
  }
  if (name.trim().length > 80) {
    return "Name must be at most 80 characters long.";
  }
  return null;
}

export function validateEmail(email: unknown): string | null {
  if (typeof email !== "string" || !EMAIL_RE.test(email.trim())) {
    return "Please enter a valid email address.";
  }
  return null;
}

export function validatePassword(password: unknown): string | null {
  if (typeof password !== "string" || password.length < 8) {
    return "Password must be at least 8 characters long.";
  }
  // Task 05 (M-B13): bcrypt silently truncates passwords at 72 bytes,
  // so a 100-character password's tail would be ignored — the user
  // would believe their full password protects the account when only
  // the first 72 bytes do. Reject anything over 72 bytes (measured in
  // UTF-8 bytes, not characters, because bcrypt counts bytes) with a
  // clear error instead of silently truncating.
  if (Buffer.byteLength(password, "utf8") > 72) {
    return "Password must be at most 72 bytes long.";
  }
  return null;
}

export function validateRegisterInput(body: unknown): string | null {
  if (typeof body !== "object" || body === null) {
    return "Invalid request body.";
  }
  // Task 08 (C-3): privilege escalation via the request body. Registration
  // NEVER grants a role — every public registration creates an ordinary
  // user. A body that tries to set role / isAdmin / admin is rejected
  // outright (not silently ignored), so a client cannot mistake a
  // stripped field for a granted one.
  const record = body as Record<string, unknown>;
  if (
    "role" in record ||
    "isAdmin" in record ||
    "admin" in record ||
    "is_admin" in record
  ) {
    return "Role cannot be set during registration.";
  }
  const { name, firstName, lastName, email, password } = record;
  // Signup now sends firstName + lastName; legacy clients sending one
  // `name` still work. Either way the combined name must pass the
  // same 2–80 character rule.
  const nameError =
    firstName !== undefined || lastName !== undefined
      ? typeof firstName !== "string" || !firstName.trim()
        ? "Please enter your first name."
        : typeof lastName !== "string" || !lastName.trim()
          ? "Please enter your last name."
          : validateName(`${firstName.trim()} ${lastName.trim()}`)
      : validateName(name);
  return nameError ?? validateEmail(email) ?? validatePassword(password) ?? null;
}

export function validateLoginInput(body: unknown): string | null {
  if (typeof body !== "object" || body === null) {
    return "Invalid request body.";
  }
  const { email, password } = body as Record<string, unknown>;
  const emailError = validateEmail(email);
  if (emailError) return emailError;
  if (typeof password !== "string" || password.length === 0) {
    return "Password is required.";
  }
  return null;
}

export function validateContactInput(body: unknown): string | null {
  if (typeof body !== "object" || body === null) {
    return "Invalid request body.";
  }
  const { name, email, message } = body as Record<string, unknown>;
  // Contact names allow up to 120 chars (the DB column width) — the 80-char
  // account-name rule does not apply here.
  if (typeof name !== "string" || name.trim().length < 2) {
    return "Name must be at least 2 characters long.";
  }
  if (name.trim().length > 120) {
    return "Name must be at most 120 characters long.";
  }
  const emailError = validateEmail(email);
  if (emailError) return emailError;
  if (typeof message !== "string" || message.trim().length === 0) {
    return "Message is required.";
  }
  if (message.trim().length > 2000) {
    return "Message must be at most 2000 characters long.";
  }
  return null;
}
