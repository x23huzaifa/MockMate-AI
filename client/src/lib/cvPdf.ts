/**
 * Real PDF export for the CV Builder (Task 05, H-7).
 *
 * Builds a text-based PDF from the structured CV Builder content with
 * jsPDF — NOT a screenshot (no html2canvas): the text stays selectable
 * and searchable, and the file is small. Layout is A4 with wrapped
 * paragraphs and page breaks; nothing here invents content, it only
 * renders the fields the user entered.
 *
 * Pure module — no DOM, no network — so it is unit-testable in node.
 * The client page (CvBuilder.tsx) calls buildCvPdf() + cvPdfToBuffer()
 * and triggers the browser download.
 */
import { jsPDF } from "jspdf";

export interface CvPdfEducation {
  school: string;
  degree: string;
  years: string;
}

export interface CvPdfProject {
  name: string;
  description: string;
}

export interface CvPdfExperience {
  title: string;
  company: string;
  years: string;
  details: string;
}

export interface CvPdfContent {
  fullName: string;
  email: string;
  phone: string;
  headline: string;
  summary: string;
  targetRole: string;
  education: CvPdfEducation[];
  skills: string[];
  projects: CvPdfProject[];
  experience: CvPdfExperience[];
  certifications: string[];
  languages: string[];
}

export function emptyCvPdfContent(): CvPdfContent {
  return {
    fullName: "",
    email: "",
    phone: "",
    headline: "",
    summary: "",
    targetRole: "",
    education: [],
    skills: [],
    projects: [],
    experience: [],
    certifications: [],
    languages: [],
  };
}

const MARGIN = 48;
const PAGE_WIDTH = 595.28; // A4 in pt
const PAGE_HEIGHT = 841.89; // A4 in pt
const BOTTOM_MARGIN = 48;
const ACCENT: [number, number, number] = [79, 124, 255];
const DARK: [number, number, number] = [24, 32, 51];
const MUTED: [number, number, number] = [100, 116, 139];

function textWidth(): number {
  return PAGE_WIDTH - MARGIN * 2;
}

/** Render structured CV content into a jsPDF document (A4, text-based). */
export function buildCvPdf(content: CvPdfContent): jsPDF {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  let y = 56;

  function ensureSpace(needed: number): void {
    if (y + needed > PAGE_HEIGHT - BOTTOM_MARGIN) {
      doc.addPage();
      y = 56;
    }
  }

  function heading(text: string): void {
    ensureSpace(30);
    y += 8;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(...ACCENT);
    doc.text(text.toUpperCase(), MARGIN, y);
    y += 6;
    doc.setDrawColor(...ACCENT);
    doc.setLineWidth(1);
    doc.line(MARGIN, y, PAGE_WIDTH - MARGIN, y);
    y += 14;
    doc.setTextColor(...DARK);
  }

  function paragraph(text: string, bold = false): void {
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(10);
    doc.setTextColor(...DARK);
    const lines = doc.splitTextToSize(text, textWidth());
    for (const line of lines) {
      ensureSpace(14);
      doc.text(line, MARGIN, y);
      y += 14;
    }
  }

  function bullet(text: string): void {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(...DARK);
    const lines = doc.splitTextToSize(text, textWidth() - 14);
    for (const line of lines) {
      ensureSpace(14);
      doc.text("•", MARGIN, y);
      doc.text(line, MARGIN + 14, y);
      y += 14;
    }
  }

  function gap(px: number): void {
    y += px;
  }

  // Header: name, headline, contact.
  doc.setFont("helvetica", "bold");
  doc.setFontSize(20);
  doc.setTextColor(...DARK);
  doc.text(content.fullName.trim() || "Your Name", MARGIN, y);
  y += 24;
  if (content.headline.trim()) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(11);
    doc.setTextColor(...MUTED);
    const lines = doc.splitTextToSize(
      content.headline.trim(),
      textWidth()
    );
    for (const line of lines) {
      ensureSpace(15);
      doc.text(line, MARGIN, y);
      y += 15;
    }
  }
  const contact = [content.email.trim(), content.phone.trim()]
    .filter(Boolean)
    .join(" · ");
  if (contact) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(...MUTED);
    ensureSpace(14);
    doc.text(contact, MARGIN, y);
    y += 14;
  }
  if (content.targetRole.trim()) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(...MUTED);
    ensureSpace(14);
    doc.text(`Target role: ${content.targetRole.trim()}`, MARGIN, y);
    y += 14;
  }
  gap(6);

  if (content.summary.trim()) {
    heading("Summary");
    paragraph(content.summary.trim());
  }
  if (content.skills.length > 0) {
    heading("Skills");
    paragraph(content.skills.join(" · "));
  }
  if (content.experience.length > 0) {
    heading("Experience");
    for (const e of content.experience) {
      const titleLine = [e.title.trim(), e.company.trim()]
        .filter(Boolean)
        .join(" — ");
      if (titleLine || e.years.trim()) {
        ensureSpace(14);
        paragraph(
          titleLine +
            (e.years.trim() ? ` (${e.years.trim()})` : ""),
          true
        );
      }
      if (e.details.trim()) {
        const lines = doc.splitTextToSize(
          e.details.trim(),
          textWidth()
        );
        for (const line of lines) {
          ensureSpace(14);
          doc.setFont("helvetica", "normal");
          doc.setFontSize(10);
          doc.text(line, MARGIN, y);
          y += 14;
        }
      }
      gap(4);
    }
  }
  if (content.projects.length > 0) {
    heading("Projects");
    for (const p of content.projects) {
      if (p.name.trim()) {
        ensureSpace(14);
        paragraph(p.name.trim(), true);
      }
      if (p.description.trim()) paragraph(p.description.trim());
      gap(4);
    }
  }
  if (content.education.length > 0) {
    heading("Education");
    for (const e of content.education) {
      const line = [
        e.school.trim(),
        [e.degree.trim(), e.years.trim()].filter(Boolean).join(", "),
      ]
        .filter(Boolean)
        .join(" — ");
      if (line) bullet(line);
    }
  }
  if (content.certifications.length > 0) {
    heading("Certifications");
    paragraph(content.certifications.join(" · "));
  }
  if (content.languages.length > 0) {
    heading("Languages");
    paragraph(content.languages.join(" · "));
  }

  return doc;
}

/** Serialize a built PDF document to a Buffer (for download / tests). */
export function cvPdfToBuffer(doc: jsPDF): Buffer {
  const out = doc.output("arraybuffer");
  return Buffer.from(out);
}

/** Serialize a built PDF document to a Blob for browser download. */
export function cvPdfToBlob(doc: jsPDF): Blob {
  // Buffer.from(arraybuffer) wraps that exact ArrayBuffer (no pool slice),
  // so .buffer is the whole PDF.
  return new Blob([cvPdfToBuffer(doc).buffer as ArrayBuffer], {
    type: "application/pdf",
  });
}

/** Download filename from the CV name/title, safe for filesystems. */
export function cvPdfFilename(
  content: CvPdfContent,
  docTitle: string
): string {
  const base = (content.fullName || docTitle || "cv")
    .trim()
    .replace(/[^\w\-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return `${base || "cv"}.pdf`;
}
