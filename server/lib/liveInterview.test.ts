import { describe, expect, it } from "vitest";
import {
  LIVE_END_MARKER,
  LIVE_MAX_QUESTIONS,
  buildInterviewerPrompt,
  buildQuestionPlan,
  candidateFirstName,
  createEndMarkerFilter,
  detectTurnLanguage,
  inferTargetRole,
  interviewPhase,
  jobRecommendations,
  parseGeminiSkillGap,
  recognitionLocaleFor,
  replyLanguage,
  requiredSkillsForRole,
  shouldEncourageEnglish,
  skillsMentioned,
  stripEndMarker,
  templateInterviewerReply,
  toLiveTurns,
  urduShare,
  validateTurnInput,
  wantsToEnd,
  type LiveTurn,
} from "./liveInterview";

const CV = {
  name: "Muhammad Huzaifa",
  email: null,
  phone: null,
  skills: ["JavaScript", "TypeScript", "React", "Node.js", "SQL"],
  education: ["BS Computer Science — The Islamia University of Bahawalpur"],
  experienceYears: null,
};

const q = (c: string): LiveTurn => ({ role: "interviewer", content: c });
const a = (c: string): LiveTurn => ({ role: "candidate", content: c });

describe("detectTurnLanguage", () => {
  it("English stays English", () => {
    expect(detectTurnLanguage("I built a React dashboard for my final year project.")).toBe("en");
    expect(detectTurnLanguage("")).toBe("en");
  });
  it("Urdu script is Urdu", () => {
    expect(detectTurnLanguage("میں نے ایک ویب سائٹ بنائی ہے")).toBe("ur");
  });
  it("Roman Urdu is detected", () => {
    expect(detectTurnLanguage("mujhe React mein kaam karna acha lagta hai")).toBe("roman-ur");
    expect(detectTurnLanguage("haan theek hai")).toBe("roman-ur");
  });
  it("English with one loan word stays English", () => {
    expect(detectTurnLanguage("I worked on the backend and it was a great experience for me")).toBe("en");
  });
  it("maps to recognition locales", () => {
    expect(recognitionLocaleFor("en")).toBe("en-US");
    expect(recognitionLocaleFor("roman-ur")).toBe("ur-PK");
  });
});

describe("replyLanguage — English by default, Urdu only when asked or struggling", () => {
  it("defaults to English", () => {
    expect(replyLanguage([])).toBe("en");
    expect(replyLanguage([q("Hi"), a("I am a CS student.")])).toBe("en");
  });
  it("one Urdu answer still gets English + a gentle nudge", () => {
    const t = [q("Hi"), a("mera naam Huzaifa hai aur main student hoon")];
    expect(replyLanguage(t)).toBe("en");
    expect(shouldEncourageEnglish(t)).toBe(true);
  });
  it("two Urdu answers in a row switch to Urdu", () => {
    const t = [q("Hi"), a("mera naam Huzaifa hai"), q("Tell me more"), a("mujhe coding acha lagta hai bohat")];
    expect(replyLanguage(t)).toBe("roman-ur");
    expect(shouldEncourageEnglish(t)).toBe(false);
  });
  it("explicit request for Urdu switches; English request switches back", () => {
    expect(replyLanguage([q("Hi"), a("can we talk in urdu please")])).not.toBe("en");
    const back = [q("Hi"), a("urdu mein baat karein"), q("..."), a("ok in english now")];
    expect(replyLanguage(back)).toBe("en");
  });
  it("urduShare counts Urdu answers", () => {
    expect(urduShare([a("mera naam hai"), a("I like React")])).toBe(0.5);
    expect(urduShare([])).toBe(0);
  });
});

describe("flow", () => {
  it("phase: opening, questioning, closing on max or request", () => {
    expect(interviewPhase([])).toBe("opening");
    expect(interviewPhase([q("Hi"), a("hello")])).toBe("questioning");
    expect(interviewPhase([q("Hi"), a("please end the interview")])).toBe("closing");
    const many: LiveTurn[] = [];
    for (let i = 0; i < LIVE_MAX_QUESTIONS; i++) many.push(q(`Q${i}`), a(`A${i}`));
    expect(interviewPhase(many)).toBe("closing");
  });
  it("end intent in English and Urdu", () => {
    expect(wantsToEnd("I'm done")).toBe(true);
    expect(wantsToEnd("interview khatam karo")).toBe(true);
    expect(wantsToEnd("I finished my degree last year")).toBe(false);
  });
  it("validateTurnInput", () => {
    expect(validateTurnInput({ cvId: 3 })).toEqual({ ok: true, value: { content: "", cvId: 3, urduVoice: false } });
    expect(validateTurnInput({ content: "  hi ", cvId: 3, urduVoice: true }).ok).toBe(true);
    expect(validateTurnInput({ content: "x", cvId: 0 }).ok).toBe(false);
    expect(validateTurnInput({ content: 5, cvId: 1 }).ok).toBe(false);
    expect(validateTurnInput({ content: "x".repeat(4001), cvId: 1 }).ok).toBe(false);
    expect(validateTurnInput(null).ok).toBe(false);
  });
  it("toLiveTurns maps roles", () => {
    expect(toLiveTurns([{ role: "assistant", content: "Q" }, { role: "user", content: "A" }])).toEqual([q("Q"), a("A")]);
  });
});

describe("question plan + prompt (the 'training')", () => {
  it("first name skips Muhammad", () => {
    expect(candidateFirstName(CV)).toBe("Huzaifa");
    expect(candidateFirstName({ ...CV, name: "Ayesha Khan" })).toBe("Ayesha");
    expect(candidateFirstName(null)).toBe("there");
  });
  it("plan is grounded in the CV", () => {
    const plan = buildQuestionPlan(CV);
    expect(plan.length).toBeLessThanOrEqual(LIVE_MAX_QUESTIONS);
    expect(plan.join(" ")).toContain("JavaScript");
    expect(plan.join(" ")).toContain("Islamia University");
    expect(buildQuestionPlan(null).length).toBeGreaterThan(4);
  });
  it("opening prompt greets by name, never announces the language rationale", () => {
    const p = buildInterviewerPrompt({
      candidateName: "Huzaifa",
      cvMatrix: "Skills: React",
      plan: buildQuestionPlan(CV),
      turns: [],
      phase: "opening",
      language: "en",
      urduVoice: false,
    });
    expect(p).toContain("Greet Huzaifa");
    expect(p).toContain("UNTRUSTED DATA — CANDIDATE CV");
    expect(p).toContain("Do NOT announce");
    expect(p).not.toMatch(/most interviews in Lahore/);
  });
  it("questioning prompt mirrors language and asks ONE question", () => {
    const turns = [q("Hi"), a("mera naam Huzaifa hai")];
    const p = buildInterviewerPrompt({
      candidateName: "Huzaifa", cvMatrix: "", plan: ["x"], turns, phase: "questioning", language: replyLanguage(turns), urduVoice: false,
    });
    expect(p).toContain("ONE next");
    expect(p).toContain("reply in simple, clear English");
    const p2 = buildInterviewerPrompt({
      candidateName: "Huzaifa", cvMatrix: "", plan: ["x"], turns, phase: "questioning", language: "ur", urduVoice: true,
    });
    expect(p2).toContain("Urdu script");
  });
  it("closing prompt requests the end marker", () => {
    const p = buildInterviewerPrompt({
      candidateName: "H", cvMatrix: "", plan: [], turns: [q("Q"), a("end the interview")], phase: "closing", language: "en", urduVoice: false,
    });
    expect(p).toContain(LIVE_END_MARKER);
  });
});

describe("end marker filter (streaming)", () => {
  it("strips a marker split across chunks", () => {
    const f = createEndMarkerFilter();
    const out = ["Thank you. ", "Good luck![[END_", "INTERVIEW]] extra"].map((c) => f.push(c)).join("") + f.flush();
    expect(out).toBe("Thank you. Good luck!");
    expect(f.ended).toBe(true);
  });
  it("passes normal text and flushes held brackets", () => {
    const f = createEndMarkerFilter();
    const out = f.push("Tell me [about") + f.push(" it [[") + f.flush();
    expect(out).toBe("Tell me [about it [[");
    expect(f.ended).toBe(false);
  });
  it("stripEndMarker", () => {
    expect(stripEndMarker(`Bye ${LIVE_END_MARKER}`)).toEqual({ text: "Bye", ended: true });
    expect(stripEndMarker("Hi")).toEqual({ text: "Hi", ended: false });
  });
});

describe("template interviewer", () => {
  const plan = buildQuestionPlan(CV);
  it("opens with the name and first plan question", () => {
    const r = templateInterviewerReply({ candidateName: "Huzaifa", plan, turns: [], phase: "opening" });
    expect(r.text).toContain("Huzaifa");
    expect(r.text).toContain(plan[0]);
    expect(r.ended).toBe(false);
  });
  it("walks the plan, then ends", () => {
    const r = templateInterviewerReply({ candidateName: "H", plan, turns: [q("1"), a("x")], phase: "questioning" });
    expect(r.text).toContain(plan[1]);
    expect(templateInterviewerReply({ candidateName: "H", plan, turns: [q("1"), a("done")], phase: "closing" }).ended).toBe(true);
  });
});

describe("end results", () => {
  it("role skills lookup", () => {
    expect(requiredSkillsForRole("Frontend Developer")).toContain("React");
    expect(requiredSkillsForRole("junior web developer")).toContain("Git");
    expect(requiredSkillsForRole("Chef")).toContain("Communication");
  });
  it("target role from what he said, else CV", () => {
    expect(inferTargetRole(CV, [a("I want to be a Backend Developer")])).toBe("Backend Developer");
    expect(typeof inferTargetRole(CV, [])).toBe("string");
  });
  it("jobs come from CV + words", () => {
    const jobs = jobRecommendations(CV, [a("I love building APIs with node")]);
    expect(jobs.length).toBeGreaterThan(0);
    expect(jobs.length).toBeLessThanOrEqual(3);
  });
  it("skillsMentioned only counts candidate words", () => {
    expect(skillsMentioned([q("Do you know Docker?"), a("I used Git and SQL")], ["Docker", "Git", "SQL"])).toEqual(["Git", "SQL"]);
  });
  it("parses Gemini JSON and rejects junk", () => {
    const g = parseGeminiSkillGap('```json\n{"targetRole":"Frontend Developer","requiredSkills":["React","Testing","react"],"shownInInterview":["React","Cooking"]}\n```');
    expect(g).toEqual({ targetRole: "Frontend Developer", requiredSkills: ["React", "Testing"], shownInInterview: ["React"] });
    expect(parseGeminiSkillGap("not json")).toBeNull();
    expect(parseGeminiSkillGap('{"targetRole":"","requiredSkills":[]}')).toBeNull();
  });
});
