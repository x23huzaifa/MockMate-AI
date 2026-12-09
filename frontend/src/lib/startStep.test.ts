import { describe, expect, it } from "vitest";
import { INTERVIEW_PATH, parseStartStep, safeNext, stepAction, stepHref, stepPath } from "./startStep";

describe("landing steps (2026-11-29)", () => {
  it("parses only the three known steps", () => {
    expect(parseStartStep("upload")).toBe("upload");
    expect(parseStartStep("talk")).toBe("talk");
    expect(parseStartStep("next")).toBe("next");
    expect(parseStartStep("admin")).toBeNull();
    expect(parseStartStep(null)).toBeNull();
  });
  it("signed-in → interview page; signed-out → login that comes back", () => {
    expect(stepHref("talk", true)).toBe("/live-interview?step=talk");
    expect(stepHref("upload", false)).toBe(`/login?next=${encodeURIComponent("/live-interview?step=upload")}`);
    expect(stepPath("next")).toBe("/live-interview?step=next");
  });
  it("safeNext keeps in-app paths and rejects everything else", () => {
    expect(safeNext("/live-interview?step=next")).toBe("/live-interview?step=next");
    expect(safeNext("/cv-builder")).toBe("/cv-builder");
    expect(safeNext(null)).toBe(INTERVIEW_PATH);
    expect(safeNext("")).toBe(INTERVIEW_PATH);
    expect(safeNext("https://evil.example")).toBe(INTERVIEW_PATH);
    expect(safeNext("//evil.example/x")).toBe(INTERVIEW_PATH);
    expect(safeNext("/\\evil.example")).toBe(INTERVIEW_PATH);
    expect(safeNext("javascript:alert(1)")).toBe(INTERVIEW_PATH);
    expect(safeNext("/x\nSet-Cookie")).toBe(INTERVIEW_PATH);
  });
  it("what each step does with / without a ready CV", () => {
    expect(stepAction("upload", true)).toBe("pick-file");
    expect(stepAction("upload", false)).toBe("pick-file");
    expect(stepAction("talk", true)).toBe("start-call");
    expect(stepAction("talk", false)).toBe("ask-upload");
    expect(stepAction("next", true)).toBe("show-cv-insights");
    expect(stepAction("next", false)).toBe("ask-upload");
  });
});

import { cvBuilderHref } from "./startStep";
describe("front-page CV Builder button", () => {
  it("signed in → CV Builder; signed out → sign in first, then back", () => {
    expect(cvBuilderHref(true)).toBe("/cv-builder");
    expect(cvBuilderHref(false)).toBe("/login?next=%2Fcv-builder");
    expect(safeNext(decodeURIComponent(cvBuilderHref(false).split("next=")[1]))).toBe("/cv-builder");
  });
});
