import { describe, expect, it } from "vitest";
import {
  SKILLS,
  drillPrompt,
  getSkill,
  templateDrillFeedback,
  validateDrillInput,
} from "./skillsAgent.js";

describe("skillsAgent", () => {
  it("defines five skills, each with real prompts and tips", () => {
    expect(SKILLS.map((s) => s.id)).toEqual([
      "star",
      "dont-know",
      "confidence",
      "assertiveness",
      "scope",
    ]);
    for (const skill of SKILLS) {
      expect(skill.prompts.length).toBe(3);
      expect(skill.tips.length).toBe(3);
      expect(skill.goal.length).toBeGreaterThan(10);
    }
  });

  it("getSkill returns null for an unknown id", () => {
    expect(getSkill("video")).toBeNull();
    expect(getSkill("star")?.title).toBe("STAR answers");
  });

  it("drillPrompt rotates deterministically", () => {
    const skill = getSkill("star")!;
    expect(drillPrompt(skill, 0)).toBe(skill.prompts[0]);
    expect(drillPrompt(skill, 3)).toBe(skill.prompts[0]);
    expect(drillPrompt(skill, 4)).toBe(skill.prompts[1]);
  });

  it("template feedback is honest about STAR gaps", () => {
    const skill = getSkill("star")!;
    const fb = templateDrillFeedback(skill, 0, {
      wordCount: 3,
      starScore: 1,
      fillerCount: 0,
    });
    expect(fb.provider).toBe("template");
    expect(fb.nextStep).toContain("STAR");
    expect(fb.nextPrompt).toBe(skill.prompts[1]);
  });

  it("template feedback praises a complete answer", () => {
    const skill = getSkill("star")!;
    const fb = templateDrillFeedback(skill, 0, {
      wordCount: 50,
      starScore: 4,
      fillerCount: 0,
    });
    expect(fb.strengths.length).toBeGreaterThan(0);
    expect(fb.nextStep).toContain("Tighten");
  });

  it("validateDrillInput rejects bad skill ids", () => {
    expect(validateDrillInput({ skillId: "video" }).ok).toBe(false);
    expect(validateDrillInput({}).ok).toBe(false);
    expect(validateDrillInput(null).ok).toBe(false);
    const good = validateDrillInput({ skillId: "confidence", answerText: "  hello  ", round: 2 });
    expect(good.ok).toBe(true);
    expect(good.value?.answerText).toBe("hello");
    expect(good.value?.round).toBe(2);
  });
});
