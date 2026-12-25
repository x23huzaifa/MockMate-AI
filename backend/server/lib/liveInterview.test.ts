import { describe, expect, it } from "vitest";
import {
  LIVE_END_MARKER,
  LIVE_MAX_QUESTIONS,
  LIVE_END_TOOL,
  LIVE_WRAP_UP_CUE,
  SARA_PERSONA,
  TEXT_OPENING_CUE,
  TranscriptCollector,
  buildChatContents,
  buildInterviewTopics,
  buildLiveSystemInstruction,
  buildQuestionPlan,
  buildTextSystemInstruction,
  candidateFirstName,
  cleanJobDescription,
  cleanPracticeFocus,
  cleanSessionSkills,
  parsePositionLevel,
  parseSessionLanguage,
  sessionSetupInstruction,
  coachModeInstruction,
  practiceFocusInstruction,
  createEndMarkerFilter,
  detectTurnLanguage,
  groundJobs,
  inferTargetRole,
  interviewPhase,
  jobRecommendations,
  liveOpeningCue,
  liveRecapCue,
  mergeJobs,
  LIVE_JOB_LIMIT,
  jobMatchPercent,
  parseGeminiSkillGap,
  recognitionLocaleFor,
  replyLanguage,
  requiredSkillsForRole,
  shouldEncourageEnglish,
  splitRoleSkills,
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
  it("topics come from the CV and are not a fixed question script", () => {
    const t = buildInterviewTopics(CV).join(" | ");
    expect(t).toContain("JavaScript in real work");
    expect(t).toContain("Islamia University");
    expect(t).not.toMatch(/\?/);
  });
});

/** Words that must never appear in what Sara is told (user rule, 2026-11-21). */
const PLACE_TALK = /lahore|karachi|islamabad|cities|city|region|most interviews in/i;
const CTX = { candidateName: "Huzaifa", cvMatrix: "Skills: React", topics: buildInterviewTopics(CV) };

describe("Sara prompt rules", () => {
  it("persona: natural, answers questions, bilingual, leans to English", () => {
    expect(SARA_PERSONA).toContain("You are Sara");
    expect(SARA_PERSONA).toContain("not a questionnaire");
    expect(SARA_PERSONA).toContain("If they ask you something, answer it properly first");
    expect(SARA_PERSONA).toContain("Urdu and Roman Urdu");
    expect(SARA_PERSONA).toContain("Reply in the language the candidate is speaking");
    expect(SARA_PERSONA).toContain("Never push them towards English");
    expect(SARA_PERSONA).toContain("Do not add an interview question in that same reply");
    expect(SARA_PERSONA).toContain("No feedback, scores, hints or corrections"); // REAL mode
    expect(SARA_PERSONA).toContain("COACH mode (the default): coach live");
    expect(SARA_PERSONA).toContain("REAL mode");
    expect(SARA_PERSONA).toContain("Never use Hindi (Devanagari) script");
    expect(SARA_PERSONA).toContain("write back in Roman Urdu");
    expect(SARA_PERSONA).toContain("ask an easier version of the question");
    expect(SARA_PERSONA).toContain("Small talk first");
    expect(SARA_PERSONA).not.toMatch(/Lahore|prefer English/i);
    expect(SARA_PERSONA).toContain("Never explain or justify which language you use");
  });

  it("never mentions Lahore, cities or regions in any prompt", () => {
    const turns = [q("Hi"), a("mera naam Huzaifa hai aur main developer banna chahta hoon")];
    const all = [
      SARA_PERSONA,
      buildLiveSystemInstruction(CTX),
      liveOpeningCue("Huzaifa"),
      LIVE_WRAP_UP_CUE,
      buildTextSystemInstruction({ ...CTX, turns: [], phase: "opening", language: "en", urduVoice: false }),
      buildTextSystemInstruction({ ...CTX, turns, phase: "questioning", language: replyLanguage(turns), urduVoice: false }),
      buildTextSystemInstruction({ ...CTX, turns, phase: "closing", language: "en", urduVoice: false }),
    ];
    for (const p of all) expect(p).not.toMatch(PLACE_TALK);
  });

  it("the CV is wrapped as data; the candidate's own words are not", () => {
    const turns = [q("Tell me about you"), a("I built a job portal in React")];
    const p = buildTextSystemInstruction({ ...CTX, turns, phase: "questioning", language: "en", urduVoice: false });
    expect(p).toContain("UNTRUSTED DATA — CANDIDATE CV");
    expect(p).not.toContain("CONVERSATION");
    expect(p).not.toContain("I built a job portal");
    expect(buildLiveSystemInstruction(CTX)).toContain("UNTRUSTED DATA — CANDIDATE CV");
  });

  it("live instruction tells Sara how to end the call with the tool", () => {
    const p = buildLiveSystemInstruction(CTX);
    expect(p).toContain(LIVE_END_TOOL);
    expect(liveOpeningCue("Huzaifa")).toContain("Greet them by first name");
  });

  it("text instruction: opening greets by name with no forced language line", () => {
    const p = buildTextSystemInstruction({ ...CTX, turns: [], phase: "opening", language: "en", urduVoice: false });
    expect(p).toContain("greet Huzaifa by first name");
    expect(p).not.toContain("Speak English");
  });

  it("text instruction: Urdu answer → understood, reply in clear English; Urdu script when asked", () => {
    const turns = [q("Hi"), a("mera naam Huzaifa hai")];
    const p = buildTextSystemInstruction({ ...CTX, turns, phase: "questioning", language: replyLanguage(turns), urduVoice: false });
    expect(p).toContain("natural spoken Urdu");
    expect(p).toContain("Roman Urdu (Latin letters)");
    const p2 = buildTextSystemInstruction({ ...CTX, turns, phase: "questioning", language: "ur", urduVoice: true });
    expect(p2).toContain("Urdu script");
  });

  it("text instruction: closing requests the end marker", () => {
    const p = buildTextSystemInstruction({ ...CTX, turns: [q("Q"), a("end the interview")], phase: "closing", language: "en", urduVoice: false });
    expect(p).toContain(LIVE_END_MARKER);
  });

  it("chat contents are real turns: interviewer = model, candidate = user", () => {
    const c = buildChatContents([q("Hello Huzaifa"), a("Hi Sara")]);
    expect(c).toEqual([
      { role: "user", parts: [{ text: TEXT_OPENING_CUE }] },
      { role: "model", parts: [{ text: "Hello Huzaifa" }] },
      { role: "user", parts: [{ text: "Hi Sara" }] },
    ]);
    expect(buildChatContents([])).toHaveLength(1);
  });
});

describe("TranscriptCollector (live call → saved turns)", () => {
  it("joins word pieces into one turn per side, candidate first", () => {
    const t = new TranscriptCollector();
    t.addInterviewer(" Nice to");
    t.addCandidate(" Main  React");
    t.addInterviewer(" meet you.");
    t.addCandidate(" seekh raha hoon");
    expect(t.flush()).toEqual([
      { role: "candidate", content: "Main React seekh raha hoon" },
      { role: "interviewer", content: "Nice to meet you." },
    ]);
    expect(t.flush()).toEqual([]);
  });
  it("skips empty sides", () => {
    const t = new TranscriptCollector();
    t.addInterviewer("Hello Huzaifa!");
    t.addCandidate("   ");
    expect(t.flush()).toEqual([{ role: "interviewer", content: "Hello Huzaifa!" }]);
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
    expect(g).toEqual({ targetRole: "Frontend Developer", requiredSkills: ["React", "Testing"], shownInInterview: ["React"], jobs: [], tips: {} });
    expect(parseGeminiSkillGap("not json")).toBeNull();
    expect(parseGeminiSkillGap('{"targetRole":"","requiredSkills":[]}')).toBeNull();
  });
});

describe("end results: job cards + skill tips (2026-11-22)", () => {
  it("template jobs carry the role's core skills split into have / learn", () => {
    const jobs = jobRecommendations(CV, [a("I also use Git every day")]);
    const fe = jobs.find((j) => j.title === "Frontend Developer")!;
    expect(fe.haveSkills).toEqual(expect.arrayContaining(["JavaScript", "TypeScript", "React", "Git"]));
    expect(fe.learnSkills.length).toBeLessThanOrEqual(4);
    expect(fe.learnSkills).not.toContain("React");
  });
  it("roles outside the skills table get no invented lists", () => {
    expect(splitRoleSkills("Junior Web3 Wizard", ["React"], [])).toEqual({ haveSkills: [], learnSkills: [] });
  });
  it("parses Gemini jobs + tips, dropping bad jobs and tips for unknown skills", () => {
    const g = parseGeminiSkillGap(JSON.stringify({
      targetRole: "Full-Stack Developer",
      requiredSkills: ["React", "Docker"],
      shownInInterview: [],
      jobs: [
        { title: "Junior MERN Developer", reason: "Your FYP uses React and Node.", haveSkills: ["React"], learnSkills: ["Docker"] },
        { title: "", reason: "no title" },
        { title: "No reason" },
      ],
      tips: { Docker: "Containerise your FYP backend and push it to GitHub.", Cooking: "x" },
    }));
    expect(g?.jobs).toEqual([
      { title: "Junior MERN Developer", reason: "Your FYP uses React and Node.", haveSkills: ["React"], learnSkills: ["Docker"] },
    ]);
    expect(g?.tips).toEqual({ docker: "Containerise your FYP backend and push it to GitHub." });
  });
  it("AI 'you have' skills must be on the CV or in his own words", () => {
    const [j] = groundJobs(
      [{ title: "X", reason: "r", haveSkills: ["React", "Kubernetes", "Git"], learnSkills: [] }],
      ["React"],
      [q("Do you know Kubernetes?"), a("I push to Git daily")]
    );
    expect(j.haveSkills).toEqual(["React", "Git"]);
  });
  it("mergeJobs: AI first, template fills new titles up to the limit", () => {
    const t = (title: string) => ({ title, reason: "r", haveSkills: [], learnSkills: [] });
    expect(mergeJobs([t("A"), t("b")], [t("B"), t("C"), t("D")], 3).map((j) => j.title)).toEqual(["A", "b", "C"]);
    expect(mergeJobs([t("A"), t("b")], [t("B"), t("C"), t("D")]).map((j) => j.title)).toEqual(["A", "b", "C", "D"]);
    expect(LIVE_JOB_LIMIT).toBe(8);
  });
  it("job match %: honest share of the role's core skills, null when unknown", () => {
    expect(jobMatchPercent(["React", "Git"], ["Docker", "SQL"])).toBe(50);
    expect(jobMatchPercent([], [])).toBeNull();
    expect(jobMatchPercent(["HTML"], [], 9)).toBe(11);
    const jobs = jobRecommendations({ skills: ["HTML", "CSS", "JavaScript", "React", "Git"] } as never, [], 8);
    expect(jobs.length).toBeGreaterThan(1);
    expect(jobs[0].title).toBe("Frontend Developer");
    expect(jobs[0].matchPercent).toBe(56);
    for (let i = 1; i < jobs.length; i++) {
      expect((jobs[i - 1].matchPercent ?? -1) >= (jobs[i].matchPercent ?? -1)).toBe(true);
    }
  });
  it("whole-word skills: 'javascript' does not count as Java, 'node js' counts as Node.js", () => {
    const turns = [{ role: "candidate" as const, content: "I use javascript and node js daily" }];
    expect(skillsMentioned(turns, ["Java", "JavaScript", "Node.js"])).toEqual(["JavaScript", "Node.js"]);
  });
  it("recap cue for a fresh reconnect carries the last lines and says not to greet again", () => {
    expect(liveRecapCue(["Sara: Hi", "Candidate: Hello"])).toContain("Candidate: Hello");
    expect(liveRecapCue(["Sara: Hi"])).toContain("Do not greet again");
    expect(liveRecapCue([])).toContain("carry on");
  });
  it("practice page job ad + focus reach Sara's prompt as data (2026-12-20)", () => {
    const ctx = {
      ...CTX,
      jobDescription: "We need a React developer who knows TypeScript and REST APIs.",
      practiceFocus: "Coach interview based on my CV",
    };
    const live = buildLiveSystemInstruction(ctx);
    expect(live).toContain("UNTRUSTED DATA — JOB AD");
    expect(live).toContain("React developer");
    expect(live).toContain("Practice focus for this session");
    const text = buildTextSystemInstruction({
      ...ctx, turns: [], phase: "opening", language: "en", urduVoice: false,
    });
    expect(text).toContain("Tailor your questions to this job ad");
    // No job ad / focus → nothing added; friend mode ignores focus.
    expect(buildLiveSystemInstruction(CTX)).not.toContain("JOB AD");
    expect(practiceFocusInstruction("anything", "friend")).toBe("");
    expect(cleanJobDescription("  hello\u0001world  ")).toBe("hello world");
    expect(cleanJobDescription(42)).toBe("");
    expect(cleanPracticeFocus("a\nb <script>")).toBe("a b script");
  });
  it("setup form reaches Sara: coaching curriculum, level, language, skills (2026-12-21)", () => {
    const setup = {
      targetJob: "Frontend Developer",
      positionLevel: "internship",
      sessionLanguage: "mix",
      sessionSkills: ["React", "TypeScript"],
      currentJobTitle: "Student",
      company: "",
    };
    const coach = sessionSetupInstruction(setup, "coach");
    expect(coach).toContain("Position level chosen on the setup form: Internship");
    expect(coach).toContain("English + Roman Urdu mix");
    expect(coach).toContain("React, TypeScript");
    expect(coach).toContain("two-minute elevator pitch");
    expect(coach).toContain("STAR answers");
    expect(coach).toContain("teach, do not test");
    const real = sessionSetupInstruction(
      { ...setup, positionLevel: "manager", sessionLanguage: "urdu", company: "TechNova" },
      "real"
    );
    expect(real).toContain("Manager");
    expect(real).toContain("Session language chosen on the setup form: Urdu");
    expect(real).toContain("Required skills for this job");
    expect(real).toContain("No hints, no teaching");
    expect(real).toContain("TechNova");
    // English Spoken: level + topic guidance from the 0024 columns.
    const english = sessionSetupInstruction(
      { ...setup, positionLevel: "beginner", targetJob: "daily-life" },
      "teach"
    );
    expect(english).toContain("BEGINNER");
    expect(english).toContain("DAILY LIFE");
    expect(sessionSetupInstruction(setup, "friend")).toBe("");
    expect(sessionSetupInstruction(null, "coach")).toBe("");
    expect(parsePositionLevel("hr")).toBe("hr");
    expect(parsePositionLevel("boss")).toBeNull();
    expect(parseSessionLanguage("roman-urdu")).toBe("urdu");
    expect(parseSessionLanguage("french")).toBeNull();
    expect(cleanSessionSkills([" React ", "react", 42, ""])).toEqual(["React"]);
    const live = buildLiveSystemInstruction({ ...CTX, coachMode: "coach", setup });
    expect(live).toContain("COACHING curriculum");
    // Practise for a specific job is coaching for one job (2026-12-25):
    // live correction/appreciation from JD + CV, never no-hints.
    const job = sessionSetupInstruction(
      { ...setup, company: "TechNova" },
      "job"
    );
    expect(job).toContain("PRACTISE FOR A SPECIFIC JOB coaching");
    expect(job).toContain("teach and coach, do not test");
    expect(job).toContain("job description and the CV together");
    expect(job).toContain("Skills for this specific job");
    expect(job).not.toContain("No hints, no teaching");
    const jobLine = coachModeInstruction("job");
    expect(jobLine).toContain("COACHING focused on one specific job");
    expect(jobLine).toContain("appreciate them warmly");
    expect(jobLine).not.toContain("Do not coach");
    expect(SARA_PERSONA).toContain("PRACTISE FOR A SPECIFIC JOB mode: like COACH mode");
    expect(coachModeInstruction("real")).toContain("Do not coach, hint or correct");
  });
});
