/**
 * Tests for the progress chart component: empty message under 2 scored
 * interviews, an accessible SVG line when there are enough.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import ProgressChart, { EMPTY_PROGRESS_TEXT } from "./ProgressChart";
import type { PastResult } from "../lib/liveInterviewApi";

function past(id: number, createdAt: string, readiness: number | null): PastResult {
  return { id, sessionId: id, targetRole: "Dev", provider: "gemini", readiness, toLearn: 1, topMatch: null, answerCount: 3, createdAt };
}

describe("ProgressChart", () => {
  it("shows the empty message with fewer than 2 scores", () => {
    const html = renderToStaticMarkup(<ProgressChart results={[past(1, "2026-11-27T00:00:00Z", 50)]} />);
    expect(html).toContain(EMPTY_PROGRESS_TEXT);
    expect(html).not.toContain("<svg");
  });

  it("draws an SVG line with a title", () => {
    const html = renderToStaticMarkup(
      <ProgressChart results={[past(2, "2026-11-29T00:00:00Z", 75), past(1, "2026-11-27T00:00:00Z", 40)]} />
    );
    expect(html).toContain("<svg");
    expect(html).toContain("<polyline");
    expect(html).toContain("<title");
    expect(html).toContain("from 40% to 75% over 2 interviews");
  });
});
