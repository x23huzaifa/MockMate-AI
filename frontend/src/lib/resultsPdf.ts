/**
 * Download the end-of-interview results as a PDF (jsPDF, text-based A4,
 * Helvetica — same approach as cvPdf.ts). It only prints what the result
 * really contains; empty sections are skipped. Pure module (no DOM), so it
 * is tested in node. Use: saveBlob(resultsPdfToBlob(buildResultsPdf(r)), resultsPdfFilename()).
 */
import { jsPDF } from "jspdf";
import type { FinishResult } from "./liveInterviewApi";

const PAGE_W = 595.28; // A4 in points
const PAGE_H = 841.89;
const MARGIN = 48;
const WIDTH = PAGE_W - MARGIN * 2;

export interface ResultsPdfOptions {
  candidateName?: string;
  /** Interview date; default = now. */
  date?: Date;
}

const SKILL_STATUS_LABEL = {
  "on-cv": "On your CV",
  "shown-in-interview": "Shown in the interview",
  missing: "To learn",
} as const;

/**
 * Helvetica in jsPDF only knows Latin letters. Swap fancy punctuation for
 * plain ASCII, and replace Urdu/other-script runs with a short marker so
 * the PDF never shows broken symbols.
 */
export function pdfSafe(text: string): string {
  return String(text ?? "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/[\u2022\u00B7]/g, "-")
    .replace(/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]+(?:\s+[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]+)*/g, "[Urdu text]")
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]+/g, "?");
}

/** Readiness %: same formula as the server's "Past interviews" row. */
export function readinessOf(result: FinishResult): { percent: number; have: number; total: number } | null {
  const gap = Array.isArray(result.skillGap) ? result.skillGap : [];
  if (gap.length === 0) return null;
  const have = gap.filter((g) => g.status !== "missing").length;
  return { percent: Math.round((have / gap.length) * 100), have, total: gap.length };
}

/** A text cursor that wraps lines and adds pages when full. */
class Writer {
  y = MARGIN;
  constructor(private doc: jsPDF) {}

  private ensure(h: number) {
    if (this.y + h > PAGE_H - MARGIN) {
      this.doc.addPage();
      this.y = MARGIN;
    }
  }

  text(value: string, size = 10.5, bold = false, indent = 0, color: [number, number, number] = [30, 30, 40]) {
    this.doc.setFont("helvetica", bold ? "bold" : "normal");
    this.doc.setFontSize(size);
    this.doc.setTextColor(...color);
    const lh = size * 1.4;
    const lines: string[] = this.doc.splitTextToSize(pdfSafe(value), WIDTH - indent);
    for (const line of lines) {
      this.ensure(lh);
      this.doc.text(line, MARGIN + indent, this.y + size);
      this.y += lh;
    }
  }

  heading(title: string) {
    this.ensure(40);
    this.y += 12;
    this.text(title, 13, true, 0, [91, 52, 196]);
    this.doc.setDrawColor(220, 214, 236);
    this.doc.line(MARGIN, this.y + 1, MARGIN + WIDTH, this.y + 1);
    this.y += 6;
  }

  gap(h = 6) {
    this.y += h;
  }
}

/** Build the PDF. Sections: summary, how you spoke, answers, English check, skill gap, jobs. */
export function buildResultsPdf(result: FinishResult, opts: ResultsPdfOptions = {}): jsPDF {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const w = new Writer(doc);
  const date = opts.date ?? new Date();

  // Title block
  w.text("MockMate AI - Interview results", 18, true);
  const who = [opts.candidateName?.trim(), result.targetRole?.trim() ? `Role: ${result.targetRole.trim()}` : ""]
    .filter(Boolean)
    .join("   |   ");
  if (who) w.text(who, 11);
  w.text(`Date: ${date.toISOString().slice(0, 10)}`, 10, false, 0, [99, 93, 118]);
  if (result.source === "cv") w.text("Based on your CV only (no interview).", 10, false, 0, [99, 93, 118]);

  // Summary
  const ready = readinessOf(result);
  if (ready) {
    w.heading("Summary");
    w.text(`Readiness: ${ready.percent}% (${ready.have} of ${ready.total} key skills on your CV or shown in the interview)`);
  }

  // How you spoke
  const s = result.speech;
  if (s && s.answerCount > 0) {
    w.heading("How you spoke");
    w.text(`Answers: ${s.answerCount}`);
    w.text(`Words: ${s.wordCount}`);
    w.text(`Filler words: ${s.fillerCount} (${s.fillerPer100Words} per 100 words)`);
    if (typeof s.wordsPerMinute === "number") w.text(`Speaking speed: ${s.wordsPerMinute} words per minute`);
  }

  // Per-answer feedback
  const answers = Array.isArray(result.answerFeedback) ? result.answerFeedback : [];
  if (answers.length > 0) {
    w.heading("Feedback on each answer");
    for (const a of answers) {
      w.text(`Q${a.n}. ${a.question}`, 10.5, true);
      w.text(`Your answer: ${a.answer}`, 10, false, 10);
      w.text(`STAR parts: ${a.starScore} of 4${a.starMissing.length ? ` (missing: ${a.starMissing.join(", ")})` : ""}`, 10, false, 10);
      if (a.good) w.text(`Good: ${a.good}`, 10, false, 10);
      if (a.improve) w.text(`Improve: ${a.improve}`, 10, false, 10);
      if (a.betterLine) w.text(`Better line: ${a.betterLine}`, 10, false, 10);
      w.gap();
    }
  }

  // English check (Real interview mode only)
  const eng = result.englishCheck;
  if (eng && eng.items.length > 0) {
    w.heading("English check");
    for (const it of eng.items) {
      w.text(`${it.kind}: "${it.said}"`, 10.5, true);
      w.text(`Better: "${it.better}"`, 10, false, 10);
      if (it.why) w.text(`Why: ${it.why}`, 10, false, 10);
      w.gap(4);
    }
    if (eng.skippedUrdu > 0) w.text(`${eng.skippedUrdu} Urdu answer(s) were not checked.`, 9.5, false, 0, [99, 93, 118]);
  }

  // Skill gap
  const skills = Array.isArray(result.skillGap) ? result.skillGap : [];
  if (skills.length > 0) {
    w.heading("Skill gap");
    for (const g of skills) {
      w.text(`- ${g.skill}: ${SKILL_STATUS_LABEL[g.status] ?? g.status}`);
      if (g.tip) w.text(`Tip: ${g.tip}`, 9.5, false, 12, [99, 93, 118]);
    }
  }

  // Job ideas
  const jobs = Array.isArray(result.jobs) ? result.jobs : [];
  if (jobs.length > 0) {
    w.heading("Job ideas");
    for (const j of jobs) {
      const pct = typeof j.matchPercent === "number" ? ` - ${j.matchPercent}% match` : "";
      w.text(`${j.title}${pct}`, 10.5, true);
      if (j.reason) w.text(j.reason, 10, false, 10);
      if (j.haveSkills.length) w.text(`You have: ${j.haveSkills.join(", ")}`, 10, false, 10);
      if (j.learnSkills.length) w.text(`To learn: ${j.learnSkills.join(", ")}`, 10, false, 10);
      w.gap(4);
    }
  }

  if (result.disclaimer) {
    w.gap(10);
    w.text(result.disclaimer, 9, false, 0, [99, 93, 118]);
  }
  return doc;
}

/** File name like "mockmate-results-2026-11-29.pdf". */
export function resultsPdfFilename(date: Date = new Date()): string {
  return `mockmate-results-${date.toISOString().slice(0, 10)}.pdf`;
}

/** For the browser download button. */
export function resultsPdfToBlob(doc: jsPDF): Blob {
  return new Blob([doc.output("arraybuffer")], { type: "application/pdf" });
}
