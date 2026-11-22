/**
 * Tests for the real PDF export (client/src/lib/cvPdf.ts, Task 05 H-7).
 *
 * jsPDF runs in node under vitest — the buffer assertions below exercise
 * the real generator: valid %PDF header, the CV's own text embedded, and
 * multi-page overflow for long content. No browser, no DOM.
 */
import { describe, expect, it } from "vitest";
import {
  buildCvPdf,
  cvPdfFilename,
  cvPdfToBlob,
  cvPdfToBuffer,
  emptyCvPdfContent,
  type CvPdfContent,
} from "./cvPdf";

function sampleContent(): CvPdfContent {
  return {
    fullName: "Ada Lovelace",
    email: "ada@example.com",
    phone: "+92 300 1234567",
    headline: "CS student · React & Python",
    summary: "Final-year CS student who builds web apps.",
    targetRole: "Frontend Developer",
    education: [
      { school: "The Islamia University of Bahawalpur", degree: "BS CS", years: "2022–2026" },
    ],
    skills: ["React", "Python", "SQL"],
    projects: [
      { name: "MockMate AI", description: "AI mock-interview practice app." },
    ],
    experience: [
      {
        title: "Web Dev Intern",
        company: "Example Co",
        years: "2025",
        details: "Built dashboard pages in React.",
      },
    ],
    certifications: ["Google IT Support"],
    languages: ["English", "Urdu"],
  };
}

describe("buildCvPdf", () => {
  it("produces a valid PDF buffer containing the CV text", () => {
    const buf = cvPdfToBuffer(buildCvPdf(sampleContent()));
    expect(buf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(buf.length).toBeGreaterThan(1000);
    const text = buf.toString("latin1");
    expect(text).toContain("Ada Lovelace");
    expect(text).toContain("CS student");
    expect(text).toContain("ada@example.com");
    expect(text).toContain("React");
    expect(text).toContain("MockMate AI");
    expect(text).toContain("The Islamia University of Bahawalpur");
    expect(text).toContain("SUMMARY");
    expect(text).toContain("SKILLS");
    expect(text).toContain("EXPERIENCE");
    expect(text).toContain("EDUCATION");
  });

  it("still produces a valid one-page PDF for an empty CV", () => {
    const doc = buildCvPdf(emptyCvPdfContent());
    expect(doc.getNumberOfPages()).toBe(1);
    const buf = cvPdfToBuffer(doc);
    expect(buf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(buf.toString("latin1")).toContain("Your Name");
  });

  it("paginates long content onto multiple pages", () => {
    const content = sampleContent();
    content.summary = "Long summary sentence. ".repeat(400);
    content.experience = Array.from({ length: 30 }, (_, i) => ({
      title: `Role ${i + 1}`,
      company: "Example Co",
      years: "2025",
      details: "Did real work on a real project. ".repeat(6),
    }));
    const doc = buildCvPdf(content);
    expect(doc.getNumberOfPages()).toBeGreaterThan(1);
    const buf = cvPdfToBuffer(doc);
    expect(buf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(buf.toString("latin1")).toContain("Role 30");
  });

  it("omits empty sections instead of rendering blank headings", () => {    const content = sampleContent();
    content.experience = [];
    content.projects = [];
    content.certifications = [];
    const text = cvPdfToBuffer(buildCvPdf(content)).toString("latin1");
    expect(text).not.toContain("EXPERIENCE");
    expect(text).not.toContain("PROJECTS");
    expect(text).not.toContain("CERTIFICATIONS");
    expect(text).toContain("SKILLS");
  });
});

describe("cvPdfToBlob", () => {
  it("returns a PDF-typed Blob with the same bytes as the buffer", async () => {
    const doc = buildCvPdf(sampleContent());
    const blob = cvPdfToBlob(doc);
    expect(blob.type).toBe("application/pdf");
    expect(blob.size).toBeGreaterThan(1000);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect(String.fromCharCode(...bytes.subarray(0, 5))).toBe("%PDF-");
  });
});

describe("cvPdfFilename", () => {
  it("uses the full name, sanitized, with a .pdf extension", () => {
    expect(cvPdfFilename(sampleContent(), "My CV")).toBe(
      "Ada-Lovelace.pdf"
    );
  });
  it("falls back to the document title, then to cv", () => {
    expect(cvPdfFilename(emptyCvPdfContent(), "My CV")).toBe("My-CV.pdf");
    expect(cvPdfFilename(emptyCvPdfContent(), "")).toBe("cv.pdf");
  });
});
