/**
 * Tests for the real PDF export (client/src/lib/cvPdf.ts).
 *
 * jsPDF runs in node under vitest — the buffer assertions below exercise
 * the real generator for EVERY style: valid %PDF header, the CV's own text
 * embedded (selectable text, not an image), empty sections skipped, and
 * multi-page overflow for long content. No browser, no DOM.
 */
import { describe, expect, it } from "vitest";
import {
  buildCvPdf,
  cvHeadline,
  cvPdfFilename,
  cvPdfToBlob,
  cvPdfToBuffer,
  detailLines,
  emptyCvPdfContent,
  type CvPdfContent,
} from "./cvPdf";
import { CV_STYLES } from "./cvStyles";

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
    projects: [{ name: "MockMate AI", description: "AI mock-interview practice app." }],
    experience: [
      {
        title: "Web Dev Intern",
        company: "Example Co",
        years: "2025",
        details: "Built dashboard pages in React.\nWrote API tests.",
      },
    ],
    certifications: ["Google IT Support"],
    languages: ["English", "Urdu"],
  };
}

/** PDF bytes as text, lower-cased so heading case per style does not matter. */
function pdfText(content: CvPdfContent, style: string): string {
  return cvPdfToBuffer(buildCvPdf(content, style)).toString("latin1").toLowerCase();
}

describe.each(CV_STYLES.map((s) => s.id))("buildCvPdf — %s style", (style) => {
  it("produces a valid PDF containing the CV's own text", () => {
    const buf = cvPdfToBuffer(buildCvPdf(sampleContent(), style));
    expect(buf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(buf.length).toBeGreaterThan(1000);
    const text = buf.toString("latin1").toLowerCase();
    for (const s of [
      "ada lovelace",
      "ada@example.com",
      "react",
      "mockmate ai",
      "the islamia university of bahawalpur",
      "wrote api tests.",
      "summary",
      "skills",
      "experience",
      "projects",
      "education",
      "languages",
    ]) {
      expect(text).toContain(s);
    }
  });

  it("still produces a one-page PDF for an empty CV", () => {
    const doc = buildCvPdf(emptyCvPdfContent(), style);
    expect(doc.getNumberOfPages()).toBe(1);
    expect(pdfText(emptyCvPdfContent(), style)).toContain("your name");
  });

  it("omits empty sections instead of rendering blank headings", () => {
    const content = sampleContent();
    content.experience = [];
    content.projects = [];
    content.certifications = [];
    const text = pdfText(content, style);
    expect(text).not.toContain("(experience)");
    expect(text).not.toContain("(projects)");
    expect(text).not.toContain("(certifications)");
    expect(text).toContain("skills");
  });

  it("paginates long content onto multiple pages", () => {
    const content = sampleContent();
    content.summary = "Long summary sentence. ".repeat(200);
    content.experience = Array.from({ length: 30 }, (_, i) => ({
      title: `Role ${i + 1}`,
      company: "Example Co",
      years: "2025",
      details: "Did real work on a real project. ".repeat(6),
    }));
    const doc = buildCvPdf(content, style);
    expect(doc.getNumberOfPages()).toBeGreaterThan(1);
    expect(pdfText(content, style)).toContain("role 30");
  });
});

describe("buildCvPdf — style handling", () => {
  it("styles really differ (different drawing output)", () => {
    const outputs = CV_STYLES.map((s) =>
      cvPdfToBuffer(buildCvPdf(sampleContent(), s.id)).length
    );
    expect(new Set(outputs).size).toBe(CV_STYLES.length);
  });
  it("accepts the legacy 'professional' id (renders as executive)", () => {
    const legacy = buildCvPdf(sampleContent(), "professional").getNumberOfPages();
    expect(legacy).toBe(1);
  });
});

describe("helpers", () => {
  it("cvHeadline falls back to the target role", () => {
    const c = emptyCvPdfContent();
    c.targetRole = "Backend Developer";
    expect(cvHeadline(c)).toBe("Backend Developer");
    c.headline = "CS student";
    expect(cvHeadline(c)).toBe("CS student");
  });
  it("detailLines strips bullet marks and blank lines", () => {
    expect(detailLines("• one\n\n- two\n* three")).toEqual(["one", "two", "three"]);
  });
});

describe("cvPdfToBlob", () => {
  it("returns a PDF-typed Blob", async () => {
    const blob = cvPdfToBlob(buildCvPdf(sampleContent(), "modern"));
    expect(blob.type).toBe("application/pdf");
    expect(blob.size).toBeGreaterThan(1000);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect(String.fromCharCode(...bytes.subarray(0, 5))).toBe("%PDF-");
  });
});

describe("cvPdfFilename", () => {
  it("uses the full name, sanitized, with a .pdf extension", () => {
    expect(cvPdfFilename(sampleContent(), "My CV")).toBe("Ada-Lovelace.pdf");
  });
  it("falls back to the document title, then to cv", () => {
    expect(cvPdfFilename(emptyCvPdfContent(), "My CV")).toBe("My-CV.pdf");
    expect(cvPdfFilename(emptyCvPdfContent(), "")).toBe("cv.pdf");
  });
});
