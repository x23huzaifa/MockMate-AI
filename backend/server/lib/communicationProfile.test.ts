/**
 * Unit tests for server/lib/communicationProfile.ts (Batch F).
 *
 * Pure validation + prompt-block builders — no DB, no env.
 */
import { describe, expect, it } from "vitest";
import {
  buildCommunicationProfileBlock,
  buildQuestionStyleLine,
  clampSpeechRate,
  DEFAULT_COMMUNICATION_PROFILE,
  validateCommunicationProfileInput,
} from "./communicationProfile.js";

describe("validateCommunicationProfileInput", () => {
  it("accepts a valid partial update", () => {
    const r = validateCommunicationProfileInput({
      tone: "formal",
      responseLength: "short",
    });
    expect(r.ok).toBe(true);
    expect(r.value).toEqual({ tone: "formal", responseLength: "short" });
  });

  it("accepts speechRate at the bounds and rejects outside them", () => {
    expect(validateCommunicationProfileInput({ speechRate: 0.5 }).ok).toBe(
      true
    );
    expect(validateCommunicationProfileInput({ speechRate: 2 }).ok).toBe(
      true
    );
    expect(validateCommunicationProfileInput({ speechRate: 0.4 }).ok).toBe(
      false
    );
    expect(validateCommunicationProfileInput({ speechRate: 2.1 }).ok).toBe(
      false
    );
    expect(validateCommunicationProfileInput({ speechRate: "1.5" }).ok).toBe(
      false
    );
  });

  it("rejects an unknown tone and an unknown chat language", () => {
    expect(validateCommunicationProfileInput({ tone: "sassy" }).ok).toBe(
      false
    );
    expect(
      validateCommunicationProfileInput({ chatLanguage: "fr" }).ok
    ).toBe(false);
  });

  it("treats an empty voice name as clearing the choice (null)", () => {
    const r = validateCommunicationProfileInput({ preferredVoiceName: "  " });
    expect(r.ok).toBe(true);
    expect(r.value?.preferredVoiceName).toBeNull();
  });

  it("accepts an explicit null voice name (clear)", () => {
    const r = validateCommunicationProfileInput({ preferredVoiceName: null });
    expect(r.ok).toBe(true);
    expect(r.value?.preferredVoiceName).toBeNull();
  });

  it("rejects an over-long voice name", () => {
    const r = validateCommunicationProfileInput({
      preferredVoiceName: "x".repeat(256),
    });
    expect(r.ok).toBe(false);
  });

  it("rejects an empty body and a non-object body", () => {
    expect(validateCommunicationProfileInput({}).ok).toBe(false);
    expect(validateCommunicationProfileInput(null).ok).toBe(false);
    expect(validateCommunicationProfileInput("formal").ok).toBe(false);
  });

  it("ignores unknown keys", () => {
    const r = validateCommunicationProfileInput({
      tone: "encouraging",
      favouriteColour: "green",
    });
    expect(r.ok).toBe(true);
    expect(r.value).toEqual({ tone: "encouraging" });
  });
});

describe("clampSpeechRate", () => {
  it("clamps into 0.5–2.0 and returns 1 for non-finite input", () => {
    expect(clampSpeechRate(1.25)).toBe(1.25);
    expect(clampSpeechRate(0.1)).toBe(0.5);
    expect(clampSpeechRate(5)).toBe(2);
    expect(clampSpeechRate(NaN)).toBe(1);
  });
});

describe("buildCommunicationProfileBlock", () => {
  it("returns empty for the default profile (no prompt change)", () => {
    expect(
      buildCommunicationProfileBlock(DEFAULT_COMMUNICATION_PROFILE)
    ).toBe("");
  });

  it("adds tone, length, depth and mixing lines for non-defaults", () => {
    const block = buildCommunicationProfileBlock({
      ...DEFAULT_COMMUNICATION_PROFILE,
      tone: "formal",
      responseLength: "short",
      technicalDetail: "simple",
      languageMix: "mixed",
    });
    expect(block).toContain("formal tone");
    expect(block).toContain("short and to the point");
    expect(block).toContain("avoiding jargon");
    expect(block).toContain("mix English");
  });

  it("adds a detailed-length line for detailed replies", () => {
    const block = buildCommunicationProfileBlock({
      ...DEFAULT_COMMUNICATION_PROFILE,
      responseLength: "detailed",
      technicalDetail: "detailed",
    });
    expect(block).toContain("thorough, detailed replies");
    expect(block).toContain("technical depth");
  });
});

describe("buildQuestionStyleLine", () => {
  it("returns empty for the default profile and for undefined", () => {
    expect(buildQuestionStyleLine(DEFAULT_COMMUNICATION_PROFILE)).toBe("");
    expect(buildQuestionStyleLine(undefined)).toBe("");
  });

  it("phrases tone and length for questions", () => {
    const line = buildQuestionStyleLine({
      ...DEFAULT_COMMUNICATION_PROFILE,
      tone: "formal",
      responseLength: "short",
    });
    expect(line).toContain("formal tone");
    expect(line).toContain("short and direct");
  });
});
