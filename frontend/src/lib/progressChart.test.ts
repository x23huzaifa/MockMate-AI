/**
 * Tests for the progress-chart maths: empty state under 2 scores,
 * point positions on the 0–100 scale, clamping and date sorting.
 */
import { describe, expect, it } from "vitest";
import { buildProgressChart, CHART_PAD, pointsFromPastResults, shortDate } from "./progressChart";
import type { PastResult } from "./liveInterviewApi";

function past(id: number, createdAt: string, readiness: number | null): PastResult {
  return { id, sessionId: id, targetRole: "Dev", provider: "gemini", readiness, toLearn: 1, topMatch: null, answerCount: 3, createdAt };
}

describe("buildProgressChart", () => {
  it("returns null with fewer than 2 real scores", () => {
    expect(buildProgressChart([])).toBeNull();
    expect(buildProgressChart([{ date: "2026-11-01T00:00:00Z", score: 50 }])).toBeNull();
    expect(
      buildProgressChart([
        { date: "2026-11-01T00:00:00Z", score: 50 },
        { date: "2026-11-02T00:00:00Z", score: null },
      ])
    ).toBeNull();
  });

  it("places 0 at the bottom and 100 at the top, spread across the width", () => {
    const m = buildProgressChart(
      [
        { date: "2026-11-01T00:00:00Z", score: 0 },
        { date: "2026-11-02T00:00:00Z", score: 100 },
      ],
      320,
      160
    )!;
    expect(m.points[0]).toMatchObject({ x: CHART_PAD.left, y: 160 - CHART_PAD.bottom });
    expect(m.points[1]).toMatchObject({ x: 320 - CHART_PAD.right, y: CHART_PAD.top });
    expect(m.polyline).toBe(`${CHART_PAD.left},${160 - CHART_PAD.bottom} ${320 - CHART_PAD.right},${CHART_PAD.top}`);
    expect(m.yTicks.map((t) => t.label)).toEqual(["0", "50", "100"]);
    expect(m.xLabels.map((l) => l.label)).toEqual(["1 Nov", "2 Nov"]);
    expect([m.first, m.last]).toEqual([0, 100]);
  });

  it("clamps scores outside 0–100", () => {
    const m = buildProgressChart([
      { date: "2026-11-01T00:00:00Z", score: -20 },
      { date: "2026-11-02T00:00:00Z", score: 140 },
    ])!;
    expect([m.first, m.last]).toEqual([0, 100]);
  });
});

describe("pointsFromPastResults", () => {
  it("uses readiness, skips nulls, oldest first", () => {
    const pts = pointsFromPastResults([
      past(3, "2026-11-29T10:00:00Z", 80),
      past(2, "2026-11-28T10:00:00Z", null),
      past(1, "2026-11-27T10:00:00Z", 40),
    ]);
    expect(pts).toEqual([
      { date: "2026-11-27T10:00:00Z", score: 40 },
      { date: "2026-11-29T10:00:00Z", score: 80 },
    ]);
  });
});

describe("shortDate", () => {
  it("formats and handles bad input", () => {
    expect(shortDate("2026-11-29T00:00:00Z")).toBe("29 Nov");
    expect(shortDate("nope")).toBe("");
  });
});
