/**
 * Guard for the SQL migration files (drizzle/migrations/*.sql).
 *
 * drizzle-kit splits each file on the exact line "--> statement-breakpoint".
 * In November 2026 a header COMMENT in 0016 contained that marker text, so
 * the split cut a statement in half and MySQL answered ER_PARSE_ERROR 1064.
 * This test makes sure the marker only ever appears as its own line, and
 * that every migration listed in the journal has its file.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const DIR = join(process.cwd(), "backend", "drizzle", "migrations");
const sqlFiles = readdirSync(DIR).filter((f) => f.endsWith(".sql"));

describe("SQL migrations", () => {
  it("has migration files", () => {
    expect(sqlFiles.length).toBeGreaterThan(0);
  });

  it.each(sqlFiles)("%s: '-->' appears only as a statement-breakpoint line", (file) => {
    const lines = readFileSync(join(DIR, file), "utf8").split(/\r?\n/);
    const bad = lines.filter((l) => l.includes("-->") && l.trim() !== "--> statement-breakpoint");
    expect(bad).toEqual([]);
  });

  it("every journal entry has its .sql file", () => {
    const journal = JSON.parse(readFileSync(join(DIR, "meta", "_journal.json"), "utf8")) as {
      entries: Array<{ tag: string }>;
    };
    for (const e of journal.entries) {
      expect(sqlFiles).toContain(`${e.tag}.sql`);
    }
  });
});
