/**
 * Real PDF export for the CV Builder — one layout per CV style.
 *
 * Builds a text-based A4 PDF with jsPDF (NOT a screenshot): the text stays
 * selectable and searchable, the file is small and ATS systems can read
 * it. Fonts are jsPDF's built-in Helvetica (sans) and Times (serif), so it
 * works offline. Nothing here invents content — it only lays out the
 * fields the user entered; empty sections are skipped.
 *
 * How it is organised (top → bottom):
 *   1. Content types (shared with the builder page).
 *   2. `Flow` — a text cursor for one column that wraps lines and starts a
 *      new page when the column is full (each column keeps its own page).
 *   3. `renderSection` — draws one section's entries into a Flow.
 *   4. One layout function per style: classic, modern, minimal, executive.
 *   5. Serialisation helpers (Buffer / Blob / filename).
 *
 * Pure module — no DOM, no network — so it is unit-testable in node.
 */
import { jsPDF } from "jspdf";
import {
  contactParts,
  getCvStyle,
  hexToRgb,
  joinNonEmpty,
  sectionLayout,
  SECTION_TITLES,
  type CvSectionKey,
  type CvStyle,
} from "./cvStyles";

// ---------------------------------------------------------------------------
// 1. Content types
// ---------------------------------------------------------------------------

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
  /** Optional (2026-11-29): city / address line. */
  address?: string;
  /** Optional photo as a small JPEG/PNG data URL; "" or missing = none. */
  photo?: string;
  photoShape?: CvPhotoShape;
  /** Uploaded CV this document was auto-filled from. */
  sourceCvId?: number;
}

export type CvPhotoShape = "square" | "rounded" | "circle";

/** True when this content has a photo AND the style shows photos. */
export function showsPhoto(c: CvPdfContent, st: CvStyle): boolean {
  return st.supportsPhoto && typeof c.photo === "string" && c.photo.startsWith("data:image/");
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

/** Headline shown under the name; falls back to the target role. */
export function cvHeadline(c: CvPdfContent): string {
  return c.headline.trim() || c.targetRole.trim();
}

/** Multi-line text → clean lines (leading "•", "-" or "*" removed). */
export function detailLines(text: string): string[] {
  return text
    .split("\n")
    .map((l) => l.replace(/^[•\-*]\s*/, "").trim())
    .filter(Boolean);
}

// ---------------------------------------------------------------------------
// 2. Page geometry + the column text cursor
// ---------------------------------------------------------------------------

type Rgb = [number, number, number];
type FontName = "helvetica" | "times";
type FontStyle = "normal" | "bold" | "italic";

const PAGE_W = 595.28; // A4 width in pt
const PAGE_H = 841.89; // A4 height in pt
const MARGIN = 50;
const BOTTOM = 50;
const INK: Rgb = [31, 27, 46];
const MUTED: Rgb = [99, 93, 118];
const WHITE: Rgb = [255, 255, 255];

interface TextStyle {
  font: FontName;
  style?: FontStyle;
  size: number;
  color: Rgb;
  /** Line height in pt (default 1.45 × size). */
  lineHeight?: number;
  /** Letter spacing in pt, used for small uppercase headings. */
  charSpace?: number;
}

function applyStyle(doc: jsPDF, s: TextStyle): void {
  doc.setFont(s.font, s.style ?? "normal");
  doc.setFontSize(s.size);
  doc.setTextColor(...s.color);
}

/**
 * A column of flowing text. `top` is where text starts on continuation
 * pages; `decorate` paints page furniture (e.g. the Modern sidebar) on
 * every new page this column creates.
 */
class Flow {
  page = 1;
  y: number;

  constructor(
    private doc: jsPDF,
    readonly x: number,
    readonly width: number,
    startY: number,
    private top: number,
    private decorate?: (doc: jsPDF) => void
  ) {
    this.y = startY;
  }

  /** Make room for `h` pt; move to the next page if the column is full. */
  ensure(h: number): void {
    if (this.y + h > PAGE_H - BOTTOM) {
      this.page += 1;
      if (this.page > this.doc.getNumberOfPages()) {
        this.doc.addPage();
        this.decorate?.(this.doc);
      }
      this.y = this.top;
    }
    this.doc.setPage(this.page);
  }

  /** Wrapped text; `indent` shifts the block right (used for bullets). */
  text(value: string, s: TextStyle, indent = 0): void {
    applyStyle(this.doc, s);
    const lh = s.lineHeight ?? s.size * 1.45;
    const lines: string[] = this.doc.splitTextToSize(value, this.width - indent);
    for (const line of lines) {
      this.ensure(lh);
      applyStyle(this.doc, s);
      this.doc.text(line, this.x + indent, this.y, { charSpace: s.charSpace });
      this.y += lh;
    }
  }

  /**
   * Items joined with " · ", wrapped between items (never mid-item), so a
   * line never ends with a dangling separator.
   */
  inlineList(items: string[], s: TextStyle): void {
    applyStyle(this.doc, s);
    const SEP = "  ·  ";
    const lines: string[] = [];
    for (const item of items) {
      const last = lines[lines.length - 1];
      const joined = last === undefined ? item : last + SEP + item;
      if (last !== undefined && this.doc.getTextWidth(joined) <= this.width) {
        lines[lines.length - 1] = joined;
      } else {
        lines.push(item);
      }
    }
    lines.forEach((line) => this.text(line, s));
  }

  /** "•" bullet with a hanging indent. */
  bullet(value: string, s: TextStyle): void {
    this.ensure(s.size * 1.45);
    applyStyle(this.doc, s);
    this.doc.text("•", this.x + 2, this.y);
    this.text(value, s, 12);
  }

  /** Bold title with an optional muted date right-aligned on line one. */
  titleWithDate(title: string, date: string, s: TextStyle): void {
    applyStyle(this.doc, { ...s, style: "normal" });
    const dateW = date ? this.doc.getTextWidth(date) + 10 : 0;
    applyStyle(this.doc, { ...s, style: "bold" });
    const lh = s.size * 1.45;
    const lines: string[] = this.doc.splitTextToSize(title, this.width - dateW);
    this.ensure(lh * 2); // keep the title with at least one line after it
    lines.forEach((line, i) => {
      this.ensure(lh);
      applyStyle(this.doc, { ...s, style: "bold" });
      this.doc.text(line, this.x, this.y);
      if (i === 0 && date) {
        applyStyle(this.doc, { ...s, style: "normal", color: MUTED });
        this.doc.text(date, this.x + this.width, this.y, { align: "right" });
      }
      this.y += lh;
    });
  }

  gap(pt: number): void {
    this.y += pt;
  }
}

// ---------------------------------------------------------------------------
// 3. Section body — the same entries for every style, styled by `body`
// ---------------------------------------------------------------------------

/** Several lines become bullets; a single line stays a paragraph. */
function renderDetails(flow: Flow, text: string, body: TextStyle): void {
  const lines = detailLines(text);
  if (lines.length === 1) flow.text(lines[0], body);
  else lines.forEach((l) => flow.bullet(l, body));
}

/**
 * Draw one section's content. `compact` = the narrow Modern sidebar, where
 * list sections read better one item per line than joined with dots.
 */
function renderSection(
  flow: Flow,
  key: CvSectionKey,
  c: CvPdfContent,
  body: TextStyle,
  compact = false
): void {
  const list = (items: string[]) =>
    compact
      ? items.forEach((it) => flow.text(it, body))
      : flow.inlineList(items, body);

  switch (key) {
    case "summary":
      flow.text(c.summary.trim(), body);
      break;
    case "skills":
    case "certifications":
    case "languages":
      list(c[key]);
      break;
    case "experience":
      c.experience.forEach((e, i) => {
        if (i > 0) flow.gap(6);
        const title = joinNonEmpty([e.title, e.company], " — ");
        if (title || e.years.trim()) flow.titleWithDate(title, e.years.trim(), body);
        if (e.details.trim()) renderDetails(flow, e.details, body);
      });
      break;
    case "projects":
      c.projects.forEach((p, i) => {
        if (i > 0) flow.gap(6);
        if (p.name.trim()) flow.titleWithDate(p.name.trim(), "", body);
        if (p.description.trim()) renderDetails(flow, p.description, body);
      });
      break;
    case "education":
      c.education.forEach((e, i) => {
        if (i > 0) flow.gap(5);
        flow.titleWithDate(e.school.trim(), e.years.trim(), body);
        if (e.degree.trim()) flow.text(e.degree.trim(), { ...body, color: MUTED });
      });
      break;
  }
}

// ---------------------------------------------------------------------------
// 4. The four style layouts
// ---------------------------------------------------------------------------

/** Classic — centred serif header, serif headings over a thin full rule. */
function renderClassic(doc: jsPDF, c: CvPdfContent, st: CvStyle): void {
  const ink = hexToRgb(st.primary);
  const body: TextStyle = { font: "times", size: 10.5, color: INK };
  const flow = new Flow(doc, MARGIN, PAGE_W - MARGIN * 2, 66, MARGIN + 10);
  const centre = PAGE_W / 2;

  applyStyle(doc, { font: "times", style: "bold", size: 24, color: ink });
  doc.text(c.fullName.trim() || "Your Name", centre, flow.y, { align: "center" });
  flow.gap(20);
  const headline = cvHeadline(c);
  if (headline) {
    applyStyle(doc, { font: "times", style: "italic", size: 12, color: MUTED });
    doc.text(headline, centre, flow.y, { align: "center", maxWidth: flow.width });
    flow.gap(16);
  }
  const contact = contactParts(c).join("   |   ");
  if (contact) {
    applyStyle(doc, { font: "times", size: 10, color: INK });
    doc.text(contact, centre, flow.y, { align: "center" });
    flow.gap(12);
  }
  doc.setDrawColor(...ink);
  doc.setLineWidth(1.2);
  doc.line(MARGIN, flow.y, PAGE_W - MARGIN, flow.y);
  flow.gap(10);

  for (const key of sectionLayout(c, "classic").main) {
    flow.ensure(52);
    flow.gap(12);
    flow.text(SECTION_TITLES[key].toUpperCase(), {
      font: "times",
      style: "bold",
      size: 12,
      color: ink,
      charSpace: 1.2,
    });
    doc.setDrawColor(190, 194, 202);
    doc.setLineWidth(0.6);
    doc.line(MARGIN, flow.y - 12, PAGE_W - MARGIN, flow.y - 12);
    flow.gap(3);
    renderSection(flow, key, c, body);
  }
}

/**
 * Draw the CV photo in a square, rounded square or circle (clip path).
 * A broken image is skipped instead of breaking the whole PDF.
 */
function drawPhoto(doc: jsPDF, c: CvPdfContent, x: number, y: number, size: number): void {
  const img = c.photo ?? "";
  const format = img.startsWith("data:image/png") ? "PNG" : "JPEG";
  const shape = c.photoShape ?? "square";
  doc.saveGraphicsState();
  try {
    if (shape === "circle") doc.circle(x + size / 2, y + size / 2, size / 2, null);
    else if (shape === "rounded") doc.roundedRect(x, y, size, size, size * 0.14, size * 0.14, null);
    else doc.rect(x, y, size, size, null);
    doc.clip();
    doc.discardPath();
    doc.addImage(img, format, x, y, size, size);
  } catch {
    // Unreadable image → CV without photo (never a failed download).
  } finally {
    doc.restoreGraphicsState();
  }
}

/** Modern — coloured left sidebar (name, contact, skills) + main column. */
function renderModern(doc: jsPDF, c: CvPdfContent, st: CvStyle): void {
  const SIDE_W = 200;
  const primary = hexToRgb(st.primary);
  const accent = hexToRgb(st.accent);
  const paintSidebar = (d: jsPDF) => {
    d.setFillColor(...primary);
    d.rect(0, 0, SIDE_W, PAGE_H, "F");
  };
  paintSidebar(doc);

  const soft: Rgb = [221, 213, 243];
  const side = new Flow(doc, 24, SIDE_W - 46, 66, 50, paintSidebar);
  const main = new Flow(doc, SIDE_W + 30, PAGE_W - SIDE_W - 70, 66, 50, paintSidebar);
  const sideBody: TextStyle = { font: "helvetica", size: 9.5, color: soft };
  const sideHead = (title: string) => {
    side.ensure(40);
    side.gap(18);
    side.text(title.toUpperCase(), {
      font: "helvetica",
      style: "bold",
      size: 9,
      color: WHITE,
      charSpace: 1.2,
    });
    side.gap(2);
  };

  // Sidebar: photo (if any), name, headline, contact, then the lists.
  if (showsPhoto(c, st)) {
    drawPhoto(doc, c, 24, 40, 96);
    side.gap(96);
  }
  side.text(c.fullName.trim() || "Your Name", {
    font: "helvetica",
    style: "bold",
    size: 20,
    color: WHITE,
    lineHeight: 24,
  });
  const headline = cvHeadline(c);
  if (headline) {
    side.gap(4);
    side.text(headline, { ...sideBody, size: 10.5 });
  }
  if (contactParts(c).length > 0) {
    sideHead("Contact");
    contactParts(c).forEach((p) => side.text(p, { ...sideBody, size: 9 }));
  }
  const layout = sectionLayout(c, "modern");
  for (const key of layout.sidebar) {
    sideHead(SECTION_TITLES[key]);
    renderSection(side, key, c, sideBody, true);
  }

  // Main column: summary, experience, projects, education.
  const body: TextStyle = { font: "helvetica", size: 10, color: INK };
  layout.main.forEach((key, i) => {
    main.ensure(52);
    if (i > 0) main.gap(16);
    main.text(SECTION_TITLES[key].toUpperCase(), {
      font: "helvetica",
      style: "bold",
      size: 11,
      color: accent,
      charSpace: 1,
    });
    doc.setFillColor(...accent);
    doc.rect(main.x, main.y - 10, 26, 2, "F");
    main.gap(6);
    renderSection(main, key, c, body);
  });
}

/** Minimal — airy, hairline rules, section labels in a left gutter. */
function renderMinimal(doc: jsPDF, c: CvPdfContent, st: CvStyle): void {
  const GUTTER = 118;
  const ink = hexToRgb(st.primary);

  // Header spans the full width, so it is drawn directly.
  applyStyle(doc, { font: "helvetica", size: 28, color: ink });
  doc.text(c.fullName.trim() || "Your Name", MARGIN, 78);
  let y = 100;
  const headline = cvHeadline(c);
  if (headline) {
    applyStyle(doc, { font: "helvetica", size: 11.5, color: MUTED });
    doc.text(headline, MARGIN, y, { maxWidth: PAGE_W - MARGIN * 2 });
    y += 17;
  }
  const contact = contactParts(c).join("     ");
  if (contact) {
    applyStyle(doc, { font: "helvetica", size: 9.5, color: MUTED });
    doc.text(contact, MARGIN, y);
    y += 14;
  }

  if (showsPhoto(c, st)) drawPhoto(doc, c, PAGE_W - MARGIN - 72, 44, 72);

  // Sections: content flows right of the gutter where the label sits.
  const flow = new Flow(doc, MARGIN + GUTTER, PAGE_W - MARGIN * 2 - GUTTER, y + 20, MARGIN + 10);
  const body: TextStyle = { font: "helvetica", size: 10, color: [55, 65, 81] };
  for (const key of sectionLayout(c, "minimal").main) {
    flow.ensure(46);
    doc.setDrawColor(229, 231, 235);
    doc.setLineWidth(0.5);
    doc.line(MARGIN, flow.y, PAGE_W - MARGIN, flow.y);
    flow.gap(20);
    applyStyle(doc, { font: "helvetica", style: "bold", size: 8.5, color: MUTED });
    doc.text(SECTION_TITLES[key].toUpperCase(), MARGIN, flow.y, { charSpace: 1.4 });
    renderSection(flow, key, c, body);
    flow.gap(14);
  }
}

/** Executive — dark full-width header band with a gold accent line. */
function renderExecutive(doc: jsPDF, c: CvPdfContent, st: CvStyle): void {
  const band = hexToRgb(st.primary);
  const gold = hexToRgb(st.accent);
  const headline = cvHeadline(c);
  const contact = contactParts(c).join("   ·   ");
  const BAND_H = 96 + (headline ? 18 : 0);

  doc.setFillColor(...band);
  doc.rect(0, 0, PAGE_W, BAND_H, "F");
  doc.setFillColor(...gold);
  doc.rect(0, BAND_H, PAGE_W, 4, "F");
  applyStyle(doc, { font: "times", style: "bold", size: 26, color: WHITE });
  doc.text(c.fullName.trim() || "Your Name", MARGIN, 52);
  let y = 75;
  if (headline) {
    applyStyle(doc, { font: "helvetica", size: 11.5, color: [248, 201, 162] });
    doc.text(headline, MARGIN, y, { maxWidth: PAGE_W - MARGIN * 2 });
    y += 18;
  }
  if (contact) {
    applyStyle(doc, { font: "helvetica", size: 9.5, color: [217, 210, 236] });
    doc.text(contact, MARGIN, y);
  }
  if (showsPhoto(c, st)) drawPhoto(doc, c, PAGE_W - MARGIN - 70, (BAND_H - 70) / 2, 70);

  const flow = new Flow(doc, MARGIN, PAGE_W - MARGIN * 2, BAND_H + 36, MARGIN + 10);
  const body: TextStyle = { font: "helvetica", size: 10, color: INK };
  sectionLayout(c, "executive").main.forEach((key, i) => {
    flow.ensure(52);
    if (i > 0) flow.gap(16);
    doc.setFillColor(...gold);
    doc.rect(MARGIN, flow.y - 9, 3.5, 11, "F");
    flow.text(
      SECTION_TITLES[key].toUpperCase(),
      { font: "helvetica", style: "bold", size: 11, color: band, charSpace: 1.1 },
      11
    );
    flow.gap(4);
    renderSection(flow, key, c, body);
  });
}

const RENDERERS = {
  classic: renderClassic,
  modern: renderModern,
  minimal: renderMinimal,
  executive: renderExecutive,
} as const;

/**
 * Render structured CV content into an A4 jsPDF document in the chosen
 * style. Legacy / unknown style ids are mapped by getCvStyle().
 */
export function buildCvPdf(content: CvPdfContent, style: unknown = "classic"): jsPDF {
  const st = getCvStyle(style);
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  doc.setProperties({ title: content.fullName.trim() || "CV" });
  RENDERERS[st.id](doc, content, st);
  doc.setPage(1);
  return doc;
}

// ---------------------------------------------------------------------------
// 5. Serialisation helpers
// ---------------------------------------------------------------------------

/** Serialize a built PDF document to a Buffer (for tests). */
export function cvPdfToBuffer(doc: jsPDF): Buffer {
  return Buffer.from(doc.output("arraybuffer"));
}

/** Serialize a built PDF document to a Blob for browser download. */
export function cvPdfToBlob(doc: jsPDF): Blob {
  return new Blob([doc.output("arraybuffer")], { type: "application/pdf" });
}

/** Filesystem-safe base name from the CV name, then the title, then "cv". */
export function cvFileBase(content: CvPdfContent, docTitle: string): string {
  const base = (content.fullName || docTitle || "cv")
    .trim()
    .replace(/[^\w\-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return base || "cv";
}

export function cvPdfFilename(content: CvPdfContent, docTitle: string): string {
  return `${cvFileBase(content, docTitle)}.pdf`;
}
