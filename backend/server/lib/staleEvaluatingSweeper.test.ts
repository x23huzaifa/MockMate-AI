/**
 * Unit tests for the stale-`evaluating` sweeper (Task 05, H-8).
 *
 * The cutoff math is pure and tested directly. The DB call itself is
 * tested with a mocked drizzle client: the fake records the update and
 * asserts the WHERE condition really is
 * `status = 'evaluating' AND updatedAt < <cutoff>` (checked by walking
 * the drizzle SQL chunks), and that the affected-row count is returned.
 *
 * What this does NOT prove: a live MySQL row actually flips — that
 * needs a real database and stays BLOCKED in this environment.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("../../drizzle/db.js", () => {
  const calls: { patch: Record<string, unknown>; where: unknown }[] = [];
  const db = {
    update: () => ({
      set: (patch: Record<string, unknown>) => ({
        where: (cond: unknown) => {
          calls.push({ patch, where: cond });
          return Promise.resolve([{ affectedRows: 2 }]);
        },
      }),
    }),
    __sweeperTestCalls: calls,
  };
  return { db };
});

import {
  STALE_EVALUATING_AFTER_MS,
  isStaleEvaluating,
  staleEvaluatingCutoff,
  sweepStaleEvaluatingSessions,
} from "./staleEvaluatingSweeper.js";

/** Flatten a drizzle SQL condition into "col = value" / "col < value" pairs. */
function conditionPairs(cond: unknown): { col: string; op: string; value: unknown }[] {
  const tokens: (string | { col: string } | { param: unknown })[] = [];
  const walk = (node: unknown): void => {
    if (node === null || typeof node !== "object") return;
    const n = node as Record<string, unknown>;
    if (Array.isArray(n.value)) {
      tokens.push((n.value as unknown[]).join(""));
      return;
    }
    if (Array.isArray(n.queryChunks)) {
      for (const ch of n.queryChunks as unknown[]) walk(ch);
      return;
    }
    if (typeof n.name === "string" && "dataType" in n) {
      tokens.push({ col: n.name as string });
      return;
    }
    if ("value" in n) {
      tokens.push({ param: n.value });
    }
  };
  walk(cond);
  const pairs: { col: string; op: string; value: unknown }[] = [];
  for (let i = 0; i + 2 < tokens.length; i++) {
    const a = tokens[i];
    const op = tokens[i + 1];
    const b = tokens[i + 2];
    if (
      typeof a === "object" &&
      "col" in a &&
      typeof op === "string" &&
      (op.includes("=") || op.includes("<")) &&
      typeof b === "object" &&
      b !== null &&
      "param" in b
    ) {
      pairs.push({ col: a.col, op: op.trim(), value: b.param });
    }
  }
  return pairs;
}

const NOW = new Date("2026-11-17T12:00:00.000Z");

describe("staleEvaluatingCutoff", () => {
  it("is exactly 10 minutes before now", () => {
    expect(STALE_EVALUATING_AFTER_MS).toBe(10 * 60 * 1000);
    expect(staleEvaluatingCutoff(NOW).getTime()).toBe(
      NOW.getTime() - 10 * 60 * 1000
    );
  });
});

describe("isStaleEvaluating", () => {
  it("is stale 11 minutes after the last update", () => {
    expect(
      isStaleEvaluating(new Date(NOW.getTime() - 11 * 60 * 1000), NOW)
    ).toBe(true);
  });

  it("is not stale 9 minutes after the last update", () => {
    expect(
      isStaleEvaluating(new Date(NOW.getTime() - 9 * 60 * 1000), NOW)
    ).toBe(false);
  });

  it("is not stale exactly at the cutoff (boundary is exclusive)", () => {
    expect(
      isStaleEvaluating(new Date(NOW.getTime() - 10 * 60 * 1000), NOW)
    ).toBe(false);
  });

  it("accepts ISO strings and rejects unparseable ones", () => {
    expect(
      isStaleEvaluating(
        new Date(NOW.getTime() - 11 * 60 * 1000).toISOString(),
        NOW
      )
    ).toBe(true);
    expect(isStaleEvaluating("not-a-date", NOW)).toBe(false);
  });
});

describe("sweepStaleEvaluatingSessions", () => {
  it("updates only evaluating rows older than the cutoff and returns the count", async () => {
    const count = await sweepStaleEvaluatingSessions(NOW);
    expect(count).toBe(2);
    const mod = (await import("../../drizzle/db.js")) as unknown as {
      db: { __sweeperTestCalls: { patch: Record<string, unknown>; where: unknown }[] };
    };
    expect(mod.db.__sweeperTestCalls).toHaveLength(1);
    const call = mod.db.__sweeperTestCalls[0];
    expect(call.patch).toEqual({ status: "awaiting_answer" });
    const pairs = conditionPairs(call.where);
    expect(
      pairs.some(
        (p) => p.col === "status" && p.op === "=" && p.value === "evaluating"
      )
    ).toBe(true);
    const updatedAt = pairs.find((p) => p.col === "updatedAt");
    expect(updatedAt).toBeDefined();
    expect(updatedAt?.op).toContain("<");
    expect((updatedAt?.value as Date).getTime()).toBe(
      NOW.getTime() - 10 * 60 * 1000
    );
  });
});
