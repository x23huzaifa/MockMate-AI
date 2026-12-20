import { describe, expect, it } from "vitest";
import { HIDDEN_APP_PATHS, HIDDEN_PUBLIC_PATHS, hiddenRouteTarget } from "./hiddenRoutes";

describe("2026-11-21 strip-down: hidden routes", () => {
  it("old app pages go to the live interview", () => {
    for (const p of ["/chat", "/jobs", "/progress", "/settings/languages", "/settings/communication", "/interview/start", "/interview/12/report", "/cvs"]) {
      expect(hiddenRouteTarget(p)).toBe("/live-interview");
    }
  });
  it("the logo-concepts dev page goes home", () => {
    expect(hiddenRouteTarget("/logo-concepts")).toBe("/");
    expect(HIDDEN_PUBLIC_PATHS).toEqual(["/logo-concepts"]);
  });
  it("the kept pages are NOT hidden", () => {
    for (const p of ["/", "/login", "/register", "/profile", "/dashboard", "/practice", "/history", "/resume", "/live-interview", "/cv-builder", "/admin", "/privacy", "/terms", "/forgot-password", "/features", "/how-it-works", "/about", "/contact"]) {
      expect(hiddenRouteTarget(p)).toBeNull();
    }
  });
  it("lists contain no duplicates and no kept page", () => {
    const all = [...HIDDEN_APP_PATHS, ...HIDDEN_PUBLIC_PATHS];
    expect(new Set(all).size).toBe(all.length);
    expect(all).not.toContain("/cv-builder");
    expect(all).not.toContain("/live-interview");
  });
});

describe("the new /settings page is not hidden (2026-11-29)", () => {
  it("/settings is a real page, old sub-pages still redirect", () => {
    expect(hiddenRouteTarget("/settings")).toBeNull();
    expect(hiddenRouteTarget("/settings/languages")).toBe("/live-interview");
  });
});
