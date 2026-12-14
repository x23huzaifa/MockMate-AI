import { describe, expect, it } from "vitest";
import { skillsInText, textHasSkill } from "./skillMatch";

describe("textHasSkill (whole-word)", () => {
  it("no longer matches inside other words", () => {
    expect(textHasSkill("I know JavaScript", "Java")).toBe(false);
    expect(textHasSkill("I build websites", "UI")).toBe(false);
    expect(textHasSkill("we used MySQL", "SQL")).toBe(false);
    expect(textHasSkill("database design", "data")).toBe(false);
  });
  it("matches real mentions, any case, with punctuation around", () => {
    expect(textHasSkill("Java, Python and C++.", "Java")).toBe(true);
    expect(textHasSkill("Java, Python and C++.", "C++")).toBe(true);
    expect(textHasSkill("I did ui/ux work", "UI")).toBe(true);
    expect(textHasSkill("SQL queries", "sql")).toBe(true);
    expect(textHasSkill("built a REST API", "REST")).toBe(true);
  });
  it("treats Node.js / nodejs / node js as one skill", () => {
    expect(textHasSkill("backend in nodejs", "Node.js")).toBe(true);
    expect(textHasSkill("backend in node js", "Node.js")).toBe(true);
    expect(textHasSkill("backend in Node.js.", "Node.js")).toBe(true);
    expect(textHasSkill("full stack and power-bi", "Full stack")).toBe(true);
    expect(textHasSkill("power-bi dashboards", "Power BI")).toBe(true);
  });
  it("skillsInText keeps the original order and spelling", () => {
    expect(skillsInText("react and git", ["Git", "React", "Go"])).toEqual(["Git", "React"]);
  });
});
