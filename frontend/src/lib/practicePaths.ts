/**
 * Practice paths for the Practice page (2026-12-20).
 *
 * Grouped cards in the dashboard layout, but the practice types are
 * MockMate's own idea, built from its existing features: Sara's four
 * modes, CV-based questions, job-role practice and English practice.
 * Every card is a real MockMate session: it opens the Live Interview
 * with Sara in the named mode, with the role and focus prefilled and
 * saved with the session (backend practiceFocus, migration 0021).
 * Minutes are a suggested session length, not a limit or a credit.
 */
import type { CoachMode } from "./interviewExtras";

export interface PracticePath {
  id: string;
  title: string;
  text: string;
  /** Job role prefilled on the interview start screen ("" = from CV). */
  role: string;
  /** Focus saved with the session; Sara shapes questions around it. */
  focus: string;
  mode: CoachMode;
  minutes: number;
}

export interface PracticeGroup {
  id: string;
  title: string;
  text: string;
  paths: PracticePath[];
}

export const PRACTICE_GROUPS: PracticeGroup[] = [
  {
    id: "core",
    title: "MockMate practice types",
    text: "Sara's modes and MockMate's own interview types.",
    paths: [
      {
        id: "sara-coach-cv",
        title: "Sara Coach Interview",
        text: "MockMate's main practice: Sara interviews you from your CV and coaches you after every answer, in easy words.",
        role: "",
        focus: "Coach interview based on my CV",
        mode: "coach",
        minutes: 10,
      },
      {
        id: "real-english-check",
        title: "Real Interview + English Check",
        text: "No hints during the interview, like the real thing. Your English mistakes are listed with corrections at the end.",
        role: "",
        focus: "Real interview with English check",
        mode: "real",
        minutes: 15,
      },
      {
        id: "learn-to-speak",
        title: "Learn to Speak with Sara",
        text: "Sara teaches you how to speak in an interview, step by step, with model lines from your own CV.",
        role: "",
        focus: "Learn to speak in an interview",
        mode: "teach",
        minutes: 10,
      },
      {
        id: "friend-chat",
        title: "Friend Chat / English Practice",
        text: "A relaxed chat with Sara to build spoken English confidence. Gentle tips, no scores.",
        role: "",
        focus: "English conversation practice",
        mode: "friend",
        minutes: 10,
      },
      {
        id: "cv-questions",
        title: "CV Questions Practice",
        text: "Sara asks about your projects, skills and experience exactly as written on your CV, with follow-ups.",
        role: "",
        focus: "Questions on my CV projects, skills and experience",
        mode: "coach",
        minutes: 15,
      },
      {
        id: "introduction-practice",
        title: "Introduction Practice",
        text: "Practise \"Tell me about yourself\" until your introduction is clear, short and confident.",
        role: "Introduction practice",
        focus: "Self introduction practice",
        mode: "coach",
        minutes: 5,
      },
    ],
  },
  {
    id: "job-specific",
    title: "Job role practice",
    text: "Pick the job you want. Sara asks that role's questions from your CV.",
    paths: [
      {
        id: "frontend-developer",
        title: "Frontend Developer",
        text: "HTML, CSS, JavaScript and React questions, plus your projects explained clearly.",
        role: "Frontend Developer",
        focus: "Frontend Developer technical interview",
        mode: "coach",
        minutes: 15,
      },
      {
        id: "backend-developer",
        title: "Backend Developer",
        text: "APIs, databases and server logic, with follow-ups on how you built things.",
        role: "Backend Developer",
        focus: "Backend Developer technical interview",
        mode: "coach",
        minutes: 15,
      },
      {
        id: "full-stack-developer",
        title: "Full-stack Developer",
        text: "Frontend and backend together: how your whole application fits and scales.",
        role: "Full-stack Developer",
        focus: "Full-stack Developer technical interview",
        mode: "real",
        minutes: 15,
      },
      {
        id: "data-analyst",
        title: "Data Analyst",
        text: "SQL, Excel and explaining numbers to people who are not technical.",
        role: "Data Analyst",
        focus: "Data Analyst interview",
        mode: "coach",
        minutes: 10,
      },
      {
        id: "customer-support",
        title: "Customer Support",
        text: "Difficult customers, patience and clear spoken English under pressure.",
        role: "Customer Support Representative",
        focus: "Customer Support interview",
        mode: "coach",
        minutes: 10,
      },
      {
        id: "teacher",
        title: "Teacher",
        text: "Classroom situations, subject knowledge and speaking with confidence.",
        role: "Teacher",
        focus: "Teacher interview",
        mode: "coach",
        minutes: 10,
      },
    ],
  },
  {
    id: "extra",
    title: "Extra practice",
    text: "Small focused practices for specific parts of the interview.",
    paths: [
      {
        id: "project-explain",
        title: "Project Explain Practice",
        text: "Explain your final-year or personal project clearly: problem, your work, tools and result.",
        role: "Project explanation",
        focus: "Explain my project clearly",
        mode: "coach",
        minutes: 10,
      },
      {
        id: "skills-questions",
        title: "Skills Questions Practice",
        text: "Sara checks the skills written on your CV one by one, so nothing surprises you.",
        role: "Skills interview",
        focus: "Questions on the skills written on my CV",
        mode: "real",
        minutes: 10,
      },
      {
        id: "behavioural-answers",
        title: "Behavioural Answers Practice",
        text: "Teamwork, difficulty and failure questions, answered with a clear story and result.",
        role: "Behavioural interview",
        focus: "Behavioural answers with examples",
        mode: "coach",
        minutes: 10,
      },
      {
        id: "salary-joining",
        title: "Salary and Joining Questions",
        text: "Answer salary expectations and joining-date questions calmly and professionally.",
        role: "Salary and joining",
        focus: "Salary expectations and joining date questions",
        mode: "coach",
        minutes: 5,
      },
      {
        id: "closing-questions",
        title: "Interview Closing Practice",
        text: "End well: thank the interviewer and ask smart questions about the job.",
        role: "Interview closing",
        focus: "Closing the interview and questions to ask",
        mode: "teach",
        minutes: 5,
      },
    ],
  },
];

/** Interview URL for a path card, with the chosen reply language. */
export function practicePathUrl(path: PracticePath, language: string): string {
  const params = new URLSearchParams();
  if (path.role) params.set("role", path.role);
  params.set("mode", path.mode);
  const focus =
    language === "roman-urdu"
      ? `${path.focus}; reply in Roman Urdu`
      : language === "mix"
        ? `${path.focus}; mix English and Roman Urdu like me`
        : path.focus;
  params.set("focus", focus);
  return `/live-interview?${params.toString()}`;
}
