import { describe, expect, it } from "vitest";
import { cvSnapshot, dedupeSkills } from "./cvSkills";

describe("CV Builder helpers", () => {
  it("dedupeSkills removes case/space duplicates and empties, keeps order", () => {
    expect(dedupeSkills(["React", " react ", "", "Node.js", "node.js", "SQL  Server", "sql server"])).toEqual([
      "React",
      "Node.js",
      "SQL Server",
    ]);
  });
  it("cvSnapshot changes when content changes", () => {
    const a = cvSnapshot("My CV", "classic", { skills: ["React"] });
    expect(cvSnapshot("My CV", "classic", { skills: ["React"] })).toBe(a);
    expect(cvSnapshot("My CV", "classic", { skills: ["React", "Git"] })).not.toBe(a);
  });
});
