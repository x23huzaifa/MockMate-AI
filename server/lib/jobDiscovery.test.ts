import { describe, expect, it } from "vitest";
import {
  coveredTopics,
  discoverySystemPrompt,
  nextDiscoveryQuestion,
  parseGeminiDiscoveryReply,
  readyToSuggest,
  suggestJobsFromText,
  topUpSuggestions,
  validateDiscoveryInput,
  wantsSuggestions,
} from "./jobDiscovery.js";

const user = (content: string) => ({ role: "user" as const, content });
const ai = (content: string) => ({ role: "assistant" as const, content });

describe("suggestJobsFromText", () => {
  it("matches roles from the user's own words and cites them", () => {
    const s = suggestJobsFromText(
      "I studied computer science and I know JavaScript and React."
    );
    expect(s[0].title).toBe("Frontend Developer");
    expect(s[0].reason).toContain("javascript");
    expect(s[0].reason).toContain("react");
    expect(s.length).toBeLessThanOrEqual(3);
  });

  it("returns labelled starter ideas when there is nothing to match", () => {
    const s = suggestJobsFromText("hello");
    expect(s).toHaveLength(3);
    expect(s[0].reason).toContain("starting point");
  });

  it("never returns a fake match score", () => {
    const s = suggestJobsFromText("I know Python and SQL.");
    for (const item of s) {
      expect(item.reason).not.toMatch(/%|score/i);
    }
  });

  it("a programmer CV maps to developer roles, never Customer Support", () => {
    // The user's real CV skills (issue #1): javascript, python, c++,
    // html, css, github, communication, problem solving.
    const s = suggestJobsFromText(
      "Skills: javascript, python, c++, html, css, github, communication, problem solving, quick learner"
    );
    expect(s.map((x) => x.title)).toContain("Frontend Developer");
    expect(s.map((x) => x.title)).not.toContain("Customer Support Executive");
    expect(s.length).toBe(3);
  });

  it("the bare soft skill 'communication' alone does not select Customer Support", () => {
    const s = suggestJobsFromText("I am good at communication and problem solving.");
    expect(s.map((x) => x.title)).not.toContain("Customer Support Executive");
  });

  it("tops a single Gemini suggestion up to 3 from the same CV text", () => {
    const one = [{ title: "Frontend Developer", reason: "You mentioned javascript." }];
    const out = topUpSuggestions(
      one,
      "Skills: javascript, python, c++, html, css, github"
    );
    expect(out).toHaveLength(3);
    expect(new Set(out.map((x) => x.title)).size).toBe(3);
    expect(out[0].title).toBe("Frontend Developer");
  });
});

describe("adaptive questioning (template engine)", () => {
  it("asks the goal first when nothing is known", () => {
    const q = nextDiscoveryQuestion([]);
    expect(q?.topic).toBe("goal");
  });

  it("skips topics the user already covered, in any order", () => {
    const msgs = [
      user("I want to be a developer."),
      ai("What have you studied?"),
      user("BS Computer Science, and I know Python and JavaScript."),
    ];
    const covered = coveredTopics(msgs);
    expect(covered).toContain("goal");
    expect(covered).toContain("education");
    expect(covered).toContain("skills");
    const q = nextDiscoveryQuestion(msgs);
    expect(q?.topic).not.toBe("goal");
    expect(q?.topic).not.toBe("education");
    expect(q?.topic).not.toBe("skills");
  });

  it("asks about salary, location, or languages when relevant — not only the example list", () => {
    const msgs = [
      user("I want to work remotely from Lahore and earn a good salary."),
    ];
    const covered = coveredTopics(msgs);
    expect(covered).toContain("workType");
    expect(covered).toContain("location");
    expect(covered).toContain("salary");
  });

  it("is done after enough topics are covered", () => {
    const msgs = [
      user("I want to be a frontend developer. I studied BS Computer Science, I know JavaScript and React, I built two projects, I am good at communication, I want remote work from Lahore."),
    ];
    expect(readyToSuggest(msgs)).toBe(true);
    expect(nextDiscoveryQuestion(msgs)).toBeNull();
  });

  it("stops asking when the user asks for suggestions and enough is known", () => {
    const msgs = [
      user("I studied commerce and I know Excel. Suggest jobs for me please."),
    ];
    expect(readyToSuggest(msgs)).toBe(true);
  });

  it("counts CV skills as covered — a CV alone covers the skills topic", () => {
    // Issue #1: before this fix only chat messages were scanned, so a
    // user who attached a CV still counted as knowing nothing.
    const msgs = [user("I uploaded my CV.")];
    const cvMatrix = "Skills: javascript, python, c++, html, css, github";
    expect(coveredTopics(msgs, cvMatrix)).toContain("skills");
    expect(coveredTopics(msgs)).not.toContain("skills");
  });

  it("'That's enough' is an explicit suggestion request", () => {
    expect(
      wantsSuggestions([
        user("That's enough — please suggest jobs for me based on what I've told you."),
      ])
    ).toBe(true);
    expect(wantsSuggestions([user("I like coding.")])).toBe(false);
  });
});

describe("parseGeminiDiscoveryReply", () => {
  it("parses strict JSON with suggestions", () => {
    const r = parseGeminiDiscoveryReply(
      JSON.stringify({
        reply: "Great, here are some ideas.",
        suggestions: [{ title: "Data Analyst", reason: "You know Excel." }],
        done: true,
      })
    );
    expect(r?.done).toBe(true);
    expect(r?.suggestions?.[0].title).toBe("Data Analyst");
  });

  it("tolerates code fences", () => {
    const r = parseGeminiDiscoveryReply(
      "```json\n" +
        JSON.stringify({ reply: "Hi.", suggestions: null, done: false }) +
        "\n```"
    );
    expect(r?.done).toBe(false);
    expect(r?.suggestions).toBeNull();
  });

  it("returns null on malformed or dishonest shapes", () => {
    expect(parseGeminiDiscoveryReply("not json")).toBeNull();
    expect(
      parseGeminiDiscoveryReply(JSON.stringify({ reply: "Hi.", done: "yes" }))
    ).toBeNull();
    expect(
      parseGeminiDiscoveryReply(
        JSON.stringify({ reply: "Hi.", suggestions: [{ title: "X" }], done: true })
      )
    ).toBeNull();
  });
});

describe("discoverySystemPrompt", () => {
  it("instructs a confident, filler-free tone", () => {
    const prompt = discoverySystemPrompt("BS Computer Science");
    expect(prompt).toMatch(/confidently/i);
    expect(prompt).toMatch(/no filler words/i);
    expect(prompt).toContain("BS Computer Science");
  });
});

describe("validateDiscoveryInput", () => {
  it("rejects empty and oversized histories", () => {
    expect(validateDiscoveryInput({ messages: [] }).ok).toBe(false);
    expect(
      validateDiscoveryInput({
        messages: Array.from({ length: 31 }, () => user("hi")),
      }).ok
    ).toBe(false);
    expect(
      validateDiscoveryInput({ messages: [user("x".repeat(1001))] }).ok
    ).toBe(false);
  });

  it("accepts a valid history", () => {
    const v = validateDiscoveryInput({ messages: [user("hello")], cvId: null });
    expect(v.ok).toBe(true);
    expect(v.value?.messages).toHaveLength(1);
  });
});
