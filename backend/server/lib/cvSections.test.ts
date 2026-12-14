/**
 * Tests for cvSections.ts — the part that splits CV text into
 * experience / projects / education entries for the CV Builder.
 */
import { describe, expect, it } from "vitest";
import { extractCvSections } from "./cvSections.js";

describe("CV bullets from Word/Symbol-font PDFs", () => {
  it("drops the private-use bullet U+F0B7 so no box '□' shows", () => {
    const text = [
      "PROJECTS",
      "MockMate AI — AI Mock Interview Platform",
      "\uF0B7 Built a chat-based mock interviewer that reads a CV.",
      "\uF0B7 Added JWT authentication.",
    ].join("\n");
    const s = extractCvSections(text);
    const lines = JSON.stringify(s);
    expect(lines).not.toContain("\uF0B7");
    expect(lines).toContain("Built a chat-based mock interviewer that reads a CV.");
  });
});
