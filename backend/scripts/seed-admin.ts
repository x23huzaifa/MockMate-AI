/**
 * Seed (or promote) the admin account — Task 08 (C-3, Option A).
 *
 * Registration NEVER grants the admin role. Run this script explicitly,
 * on the server, with access to the real database:
 *
 *   pnpm seed:admin
 *
 * Credentials come from the environment (never from the command line,
 * where they would land in shell history):
 *
 *   ADMIN_EMAIL     (required)  e.g. admin@example.com
 *   ADMIN_NAME      (optional)  display name, default "Administrator"
 *   ADMIN_PASSWORD  (optional)  if unset and stdin is a terminal, the
 *                               script prompts for it WITHOUT echoing.
 *
 * On Windows PowerShell:
 *   $env:ADMIN_EMAIL="admin@example.com"; $env:ADMIN_PASSWORD="..."; pnpm seed:admin
 *
 * The script is idempotent: running it twice for the same email creates
 * no duplicate. An existing ordinary user is promoted to admin (and their
 * tokenVersion is bumped, invalidating their old tokens); an existing
 * admin is reported and left alone. The password and its hash are never
 * printed or logged — output is only the action, the user id, and the
 * email. Requires .env (DATABASE_URL + JWT_SECRET) to be present.
 */
import { eq, sql } from "drizzle-orm";
import { db } from "../drizzle/db.js";
import { users } from "../drizzle/schema.js";
import { hashPassword } from "../server/lib/password.js";
import { isEmailConfigured } from "../server/lib/email.js";
import { logAudit } from "../server/lib/audit.js";
import {
  seedAdminAccount,
  validateSeedAdminInput,
  type SeedAdminDeps,
} from "../server/lib/adminSeed.js";

/** Read a password from the terminal without echoing it. */
async function promptHiddenPassword(prompt: string): Promise<string> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error(
      "ADMIN_PASSWORD is not set and stdin is not a terminal — set ADMIN_PASSWORD in the environment and retry."
    );
  }
  const readline = await import("node:readline");
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  // Raw mode suppresses echo; restore it no matter how we exit.
  const stdin = process.stdin as NodeJS.ReadStream & {
    setRawMode?: (mode: boolean) => void;
  };
  const hadRawMode = stdin.isRaw;
  try {
    process.stdout.write(prompt);
    if (stdin.setRawMode) stdin.setRawMode(true);
    let password = "";
    for await (const chunk of process.stdin) {
      const text = chunk.toString("utf8");
      for (const ch of text) {
        if (ch === "\r" || ch === "\n") {
          process.stdout.write("\n");
          return password;
        }
        if (ch === "\u0003") throw new Error("Cancelled.");
        if (ch === "\u007f" || ch === "\b") {
          password = password.slice(0, -1);
        } else {
          password += ch;
        }
      }
    }
    return password;
  } finally {
    if (stdin.setRawMode) stdin.setRawMode(Boolean(hadRawMode));
    rl.close();
  }
}

async function main(): Promise<void> {
  const email = process.env.ADMIN_EMAIL?.trim() ?? "";
  const name = process.env.ADMIN_NAME?.trim() || "Administrator";
  let password = process.env.ADMIN_PASSWORD ?? "";
  if (password === "") {
    password = await promptHiddenPassword("Admin password (hidden): ");
  }
  const input = { email, name, password };
  const validationError = validateSeedAdminInput(input);
  if (validationError) {
    throw new Error(`Invalid admin input: ${validationError}`);
  }
  const deps: SeedAdminDeps = {
    findByEmail: async (emailArg) => {
      const rows = await db
        .select({ id: users.id, role: users.role, tokenVersion: users.tokenVersion })
        .from(users)
        .where(eq(users.email, emailArg))
        .limit(1);
      return rows[0] ?? null;
    },
    createUser: async (values) => {
      const ids = await db
        .insert(users)
        .values({ ...values, role: "admin" })
        .$returningId();
      return ids[0].id;
    },
    promoteToAdmin: async (userId) => {
      await db
        .update(users)
        .set({ role: "admin", tokenVersion: sql`${users.tokenVersion} + 1` })
        .where(eq(users.id, userId));
    },
    hashPassword,
    // E-10 (option a): the seeded admin is auto-verified at creation
    // when SMTP is unconfigured (see server/lib/adminSeed.ts).
    isEmailConfigured,
  };
  const result = await seedAdminAccount(deps, input);
  try {
    await logAudit(result.userId, "admin.user.seeded", "user", result.userId, {
      email: result.email,
      action: result.action,
    });
  } catch (err) {
    // The account already exists at this point; a failed audit row must
    // not hide that — warn loudly instead of failing the run.
    console.error(
      "[seed:admin] WARNING: admin account was created/promoted but the audit row could not be written:",
      err instanceof Error ? err.message : String(err)
    );
  }
  console.log(
    `[seed:admin] ${result.action}: admin ${result.email} (user id ${result.userId})`
  );
}

main().catch((err: unknown) => {
  console.error(
    "[seed:admin] FAILED:",
    err instanceof Error ? err.message : String(err)
  );
  process.exit(1);
});
