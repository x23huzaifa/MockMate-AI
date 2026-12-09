import { describe, expect, it } from "vitest";
import { freeLearnLink } from "./learnLinks";

describe("freeLearnLink", () => {
  it("official free docs for known skills (any case)", () => {
    expect(freeLearnLink("React")).toBe("https://react.dev/learn");
    expect(freeLearnLink(" node.js ")).toBe("https://nodejs.org/en/learn");
  });
  it("unknown skill → encoded YouTube search, always https", () => {
    const u = freeLearnLink("C# & .NET");
    expect(u.startsWith("https://www.youtube.com/results?search_query=")).toBe(true);
    expect(u).toContain(encodeURIComponent("learn C# & .NET free course"));
  });
});
