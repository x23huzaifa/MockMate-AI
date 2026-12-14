/**
 * Tests for the simple PDF text fallback and its use in extractCvText.
 * The PDF below is a real ReportLab-style file (ASCII85 + Flate content
 * stream) that pdf-parse's old pdf.js rejects with "bad XRef entry".
 */
import { describe, expect, it } from "vitest";
import { deflateSync } from "node:zlib";
import { extractPdfTextFallback } from "./pdfTextFallback.js";
import { extractCvText, parseCvText } from "./cvParser.js";

function a85(buf: Buffer): string {
  let out = "";
  for (let i = 0; i < buf.length; i += 4) {
    const chunk = buf.subarray(i, i + 4);
    const pad = 4 - chunk.length;
    const b = Buffer.concat([chunk, Buffer.alloc(pad)]);
    let v = b.readUInt32BE(0);
    if (v === 0 && pad === 0) {
      out += "z";
      continue;
    }
    const digits: string[] = [];
    for (let k = 0; k < 5; k++) {
      digits.unshift(String.fromCharCode((v % 85) + 33));
      v = Math.floor(v / 85);
    }
    out += digits.join("").slice(0, 5 - pad);
  }
  return out + "~>";
}

/** Build a small, valid PDF the way ReportLab writes it. */
function reportLabStylePdf(lines: string[]): Buffer {
  const content = lines
    .map((l, i) => `BT /F1 12 Tf 1 0 0 1 72 ${720 - i * 16} Tm (${l.replace(/[()\\]/g, (c) => `\\${c}`)}) Tj ET`)
    .join("\n");
  const stream = a85(deflateSync(Buffer.from(content, "latin1")));
  const objs = [
    "<< /F1 2 0 R >>",
    "<< /BaseFont /Helvetica /Encoding /WinAnsiEncoding /Name /F1 /Subtype /Type1 /Type /Font >>",
    "<< /Contents 6 0 R /MediaBox [ 0 0 595 842 ] /Parent 5 0 R /Resources << /Font 1 0 R >> /Type /Page >>",
    "<< /Pages 5 0 R /Type /Catalog >>",
    "<< /Count 1 /Kids [ 3 0 R ] /Type /Pages >>",
    `<< /Filter [ /ASCII85Decode /FlateDecode ] /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.3\n% ReportLab Generated PDF document\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) pdf += `${String(off).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Root 4 0 R /Size ${objs.length + 1} >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

const LINES = [
  "Muhammad Huzaifa",
  "Email: test.user@example.com",
  "Skills: JavaScript, TypeScript, React, Node.js, SQL (MySQL)",
  "Education: BS Computer Science",
];

describe("extractPdfTextFallback", () => {
  it("reads text lines from an ASCII85 + Flate content stream", () => {
    const text = extractPdfTextFallback(reportLabStylePdf(LINES));
    expect(text.split("\n")).toEqual(LINES);
  });
  it("returns an empty string for bytes that are not a PDF", () => {
    expect(extractPdfTextFallback(Buffer.from("hello world"))).toBe("");
  });
});

describe("extractCvText (PDF)", () => {
  it("pdf-parse really rejects this PDF (so the fallback is what reads it)", async () => {
    const { default: pdfParse } = await import("pdf-parse");
    await expect(pdfParse(reportLabStylePdf(LINES))).rejects.toThrow();
  });
  it("still reads the CV when pdf-parse cannot, and finds the skills", async () => {
    const text = await extractCvText(reportLabStylePdf(LINES), "pdf");
    expect(text).toContain("Muhammad Huzaifa");
    const parsed = parseCvText(text);
    expect(parsed.fields.skills).toEqual(expect.arrayContaining(["javascript", "react", "sql"]));
  });
});
