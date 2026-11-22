/**
 * Unit tests for server/lib/memory.ts (Batch F).
 *
 * Pure validation, secret guard, and context builder — no DB, no env.
 */
import { describe, expect, it } from "vitest";
import {
  buildMemoryContextBlock,
  looksLikeSecret,
  ownsMemoryItem,
  validateMemoryItemInput,
  validateMemoryItemPatch,
} from "./memory.js";

describe("looksLikeSecret", () => {
  it("flags Google API keys, sk- keys, GitHub tokens, and PEM keys", () => {
    expect(looksLikeSecret("key is AIzaSyD1234567890abcdef")).toBe(true);
    expect(looksLikeSecret("sk-abcdefghijklmnopqrst")).toBe(true);
    expect(looksLikeSecret("token ghp_abcdefghij1234")).toBe(true);
    expect(
      looksLikeSecret("-----BEGIN RSA PRIVATE KEY-----\nMIIE...")
    ).toBe(true);
  });

  it("flags password=/api-key= assignments", () => {
    expect(looksLikeSecret("password=hunter2")).toBe(true);
    expect(looksLikeSecret("my api-key: abcdefgh1234")).toBe(true);
  });

  it("does not flag ordinary sentences about passwords or work", () => {
    expect(looksLikeSecret("my password is weak, I should change it")).toBe(
      false
    );
    expect(
      looksLikeSecret("I prefer short answers and morning interviews")
    ).toBe(false);
    expect(looksLikeSecret("Remember to practise system design")).toBe(false);
  });
});

describe("validateMemoryItemInput", () => {
  it("accepts a valid item", () => {
    const r = validateMemoryItemInput({
      kind: "preference",
      title: "Short answers",
      content: "I prefer short, direct feedback.",
    });
    expect(r.ok).toBe(true);
    expect(r.value).toEqual({
      kind: "preference",
      title: "Short answers",
      content: "I prefer short, direct feedback.",
    });
  });

  it("rejects an unknown kind, empty title/content, and over-long content", () => {
    expect(
      validateMemoryItemInput({ kind: "secret", title: "t", content: "c" })
        .ok
    ).toBe(false);
    expect(
      validateMemoryItemInput({ kind: "note", title: " ", content: "c" }).ok
    ).toBe(false);
    expect(
      validateMemoryItemInput({ kind: "note", title: "t", content: " " }).ok
    ).toBe(false);
    expect(
      validateMemoryItemInput({
        kind: "note",
        title: "t",
        content: "x".repeat(2001),
      }).ok
    ).toBe(false);
  });

  it("rejects secret-looking content", () => {
    const r = validateMemoryItemInput({
      kind: "note",
      title: "My key",
      content: "GEMINI_API_KEY=AIzaSyD1234567890abcdef",
    });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/secret/i);
  });
});

describe("validateMemoryItemPatch", () => {
  it("accepts a partial update and rejects an empty one", () => {
    const r = validateMemoryItemPatch({ title: "New title" });
    expect(r.ok).toBe(true);
    expect(r.value).toEqual({ title: "New title" });
    expect(validateMemoryItemPatch({}).ok).toBe(false);
    expect(validateMemoryItemPatch({ kind: "nope" }).ok).toBe(false);
  });
});

describe("ownsMemoryItem", () => {
  it("is true only for the owner's row", () => {
    const row = {
      id: 1,
      userId: 7,
      kind: "note",
      title: "t",
      content: "c",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    expect(ownsMemoryItem(row, 7)).toBe(true);
    expect(ownsMemoryItem(row, 8)).toBe(false);
    expect(ownsMemoryItem(null, 7)).toBe(false);
  });
});

describe("buildMemoryContextBlock", () => {
  it("returns empty when there is nothing to remember", () => {
    expect(
      buildMemoryContextBlock({ items: [], sessions: [], conversations: [] })
    ).toBe("");
  });

  it("formats explicit items first, then sessions, then chats", () => {
    const block = buildMemoryContextBlock({
      items: [
        {
          kind: "preference",
          title: "Short answers",
          content: "I prefer short feedback.",
        },
      ],
      sessions: [
        {
          jobRole: "Frontend Developer",
          status: "completed",
          date: "2026-11-18",
          totalQuestions: 5,
        },
      ],
      conversations: [{ title: "CV help", date: "2026-11-17" }],
    });
    expect(block).toContain("[preference] Short answers");
    expect(block).toContain("Frontend Developer — completed");
    expect(block).toContain("CV help (last active 2026-11-17)");
    // Explicit items come before the derived recap.
    expect(block.indexOf("Short answers")).toBeLessThan(
      block.indexOf("Frontend Developer")
    );
  });

  it("caps items, sessions, and conversations", () => {
    const block = buildMemoryContextBlock({
      items: Array.from({ length: 30 }, (_, i) => ({
        kind: "note",
        title: `Item ${i}`,
        content: "x",
      })),
      sessions: Array.from({ length: 10 }, (_, i) => ({
        jobRole: `Role ${i}`,
        status: "completed",
        date: "2026-11-18",
        totalQuestions: 5,
      })),
      conversations: Array.from({ length: 10 }, (_, i) => ({
        title: `Chat ${i}`,
        date: "2026-11-18",
      })),
    });
    expect(block).toContain("Item 19");
    expect(block).not.toContain("Item 20");
    expect(block).toContain("Role 4");
    expect(block).not.toContain("Role 5");
    expect(block).toContain("Chat 2");
    expect(block).not.toContain("Chat 3");
    expect(block.length).toBeLessThanOrEqual(4000);
  });

  it("skips malformed rows instead of crashing", () => {
    const block = buildMemoryContextBlock({
      items: [
        { kind: undefined, title: "t", content: "c" } as unknown as {
          kind: string;
          title: string;
          content: string;
        },
        { kind: "note", title: "Good", content: "Kept." },
      ],
      sessions: [
        {
          jobRole: "Role",
          status: undefined,
          date: "2026-11-18",
          totalQuestions: 5,
        } as unknown as {
          jobRole: string;
          status: string;
          date: string;
          totalQuestions: number;
        },
      ],
      conversations: [],
    });
    expect(block).toContain("Good");
    expect(block).not.toContain("undefined");
  });
});
