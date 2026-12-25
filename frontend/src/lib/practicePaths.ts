/**
 * Practice paths for the Practice page (2026-12-20).
 *
 * Sara's four main modes sit at the top of the Practice page as
 * cards (2026-12-21); below them MockMate's own practice types,
 * job-role practice and extra practice stay as they were.
 * Every card opens the pre-interview setup page first (mode heading,
 * disclaimer/requirements, job form, reply language), which then
 * starts the Live Interview with the role and focus saved with the
 * session (backend practiceFocus, migration 0021).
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
  /** Job role practice only: role skills auto-filled into the form. */
  skills?: string[];
}

export interface PracticeGroup {
  id: string;
  title: string;
  text: string;
  paths: PracticePath[];
}


/**
 * Sara's four main modes (2026-12-22: "Practise for a specific job"
 * added as its own mode; 2026-12-25 Huzaifa changed it to coaching
 * for one specific job, like Coaching Mode; Friendly Talk
 * was removed as a separate mode 2026-12-21), shown as cards at the
 * top of the Practice page. Each maps to its own backend
 * mode/prompt: coach, job, real, teach (English Spoken).
 */
export const MAIN_MODES: PracticePath[] = [
  {
    id: "coaching-mode",
    title: "Coaching Mode",
    text: "Sara interviews you from your CV and coaches you after every answer, in easy words.",
    role: "",
    focus: "Coach interview based on my CV",
    mode: "coach",
    minutes: 10,
  },
  {
    id: "practise-specific-job",
    title: "Practise for a specific job",
    text: "Paste one job description and Sara coaches you for that exact job — she corrects and appreciates you after every answer.",
    role: "",
    focus: "Coaching for this specific job",
    mode: "job",
    minutes: 15,
  },
  {
    id: "real-interview",
    title: "Real Interview",
    text: "No hints during the interview, like the real thing. Your English mistakes are listed with corrections at the end.",
    role: "",
    focus: "Real interview with English check",
    mode: "real",
    minutes: 15,
  },
  {
    id: "english-spoken",
    title: "English Spoken and Communication",
    text: "A friendly chat with Sara to improve your spoken English and communication. She corrects your sentences and words as you talk.",
    role: "",
    focus: "English spoken and communication practice",
    mode: "teach",
    minutes: 10,
  },
];

export const PRACTICE_GROUPS: PracticeGroup[] = [
  {
    id: "core",
    title: "MockMate practice types",
    text: "MockMate's own interview types, from your CV.",
    paths: [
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
        mode: "job",
        minutes: 15,
        skills: ["HTML","CSS","JavaScript","React","Responsive design","Git"],
      },
      {
        id: "backend-developer",
        title: "Backend Developer",
        text: "APIs, databases and server logic, with follow-ups on how you built things.",
        role: "Backend Developer",
        focus: "Backend Developer technical interview",
        mode: "job",
        minutes: 15,
        skills: ["Node.js","REST APIs","Databases","Authentication","Git"],
      },
      {
        id: "full-stack-developer",
        title: "Full-stack Developer",
        text: "Frontend and backend together: how your whole application fits and scales.",
        role: "Full-stack Developer",
        focus: "Full-stack Developer technical interview",
        mode: "job",
        minutes: 15,
        skills: ["HTML","CSS","JavaScript","React","Node.js","REST APIs","Databases","Git"],
      },
      {
        id: "data-analyst",
        title: "Data Analyst",
        text: "SQL, Excel and explaining numbers to people who are not technical.",
        role: "Data Analyst",
        focus: "Data Analyst interview",
        mode: "job",
        minutes: 10,
        skills: ["SQL","Excel","Data cleaning","Charts and reports","Statistics basics"],
      },
      {
        id: "customer-support",
        title: "Customer Support",
        text: "Difficult customers, patience and clear spoken English under pressure.",
        role: "Customer Support Representative",
        focus: "Customer Support interview",
        mode: "job",
        minutes: 10,
        skills: ["Communication","Patience","Problem solving","Spoken English","Customer handling"],
      },
      {
        id: "teacher",
        title: "Teacher",
        text: "Classroom situations, subject knowledge and speaking with confidence.",
        role: "Teacher",
        focus: "Teacher interview",
        mode: "job",
        minutes: 10,
        skills: ["Subject knowledge","Classroom management","Communication","Lesson planning","Patience"],
      },
    ],
  },
  {
    id: "extra",
    title: "Extra drills",
    text: "Small focused drills for specific parts of the interview — all in Coaching Mode, Sara corrects and appreciates you after every answer.",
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
        mode: "coach",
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
        mode: "coach",
        minutes: 5,
      },
    ],
  },
];

/** Setup-page URL for a card; reply language is chosen there. */
export function practicePathUrl(path: PracticePath): string {
  const params = new URLSearchParams();
  params.set("mode", path.mode);
  params.set("title", path.title);
  if (path.role) params.set("role", path.role);
  params.set("focus", path.focus);
  if (path.skills?.length) {
    // Job role practice: form auto-fills from the role; the user only
    // chooses coaching vs real interview and whether to upload a CV.
    params.set("rolePractice", "1");
    params.set("skills", path.skills.join(", "));
  }
  return `/interview-setup?${params.toString()}`;
}
