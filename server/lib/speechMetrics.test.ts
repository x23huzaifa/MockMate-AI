import { describe, expect, it } from "vitest";
import {
  analyzeStar,
  computeSpeechMetrics,
  overallLabel,
} from "./speechMetrics.js";

describe("computeSpeechMetrics", () => {
  it("counts words, sentences and estimates duration from text only", () => {
    const m = computeSpeechMetrics(
      "I built the checkout flow. It was slow, so I profiled it and cut load time in half."
    );
    expect(m.wordCount).toBe(18);
    expect(m.sentenceCount).toBe(2);
    expect(m.avgWordsPerSentence).toBe(9);
    expect(m.estimatedDurationSeconds).toBeGreaterThan(0);
    expect(m.fillerCount).toBe(0);
    expect(m.pauseMarkers).toBe(0);
  });

  it("counts fillers and hedging words per 100 words", () => {
    const m = computeSpeechMetrics(
      "Um, like, you know, the project was, um, basically delayed, maybe because of scope."
    );
    expect(m.fillerCount).toBeGreaterThanOrEqual(4);
    expect(m.fillerPer100Words).toBeGreaterThan(0);
    expect(m.hedgingCount).toBeGreaterThanOrEqual(1);
  });

  it("counts literal pause markers, never audio pauses", () => {
    const m = computeSpeechMetrics("Well... I paused — then decided.");
    expect(m.pauseMarkers).toBe(2);
  });

  it("returns zeros for an empty answer", () => {
    const m = computeSpeechMetrics("");
    expect(m.wordCount).toBe(0);
    expect(m.sentenceCount).toBe(0);
    expect(m.avgWordsPerSentence).toBe(0);
    expect(m.fillerPer100Words).toBe(0);
    expect(m.star.score).toBe(0);
  });
});

describe("analyzeStar", () => {
  it("detects all four STAR components when present", () => {
    const star = analyzeStar(
      "When our checkout was slow, my task was to fix it. I implemented caching and the result was a 40% faster page."
    );
    expect(star.score).toBe(4);
    expect(star.missing).toEqual([]);
  });

  it("lists exactly the missing components", () => {
    const star = analyzeStar("I implemented caching and it worked well.");
    expect(star.action).toBe(true);
    expect(star.situation).toBe(false);
    expect(star.missing).toContain("situation");
    expect(star.missing).toContain("result");
  });
});

describe("overallLabel", () => {
  it("labels a null mean honestly", () => {
    expect(overallLabel(null)).toBe("No answers yet");
  });
  it("maps real means to labels", () => {
    expect(overallLabel(1.5)).toBe("Keep practicing");
    expect(overallLabel(3)).toBe("Developing");
    expect(overallLabel(4)).toBe("Strong");
    expect(overallLabel(4.8)).toBe("Outstanding");
  });
});
