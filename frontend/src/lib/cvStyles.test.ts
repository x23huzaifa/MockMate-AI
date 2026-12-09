/**
 * Tests for the CV style list (client/src/lib/cvStyles.ts): the old → new
 * id mapping that keeps saved documents working, and the shared section
 * model the preview / HTML / PDF all use.
 */
import { describe, expect, it } from "vitest";
import {
  CV_STYLES,
  getCvStyle,
  hexToRgb,
  normalizeCvStyle,
  sectionLayout,
} from "./cvStyles";
import { emptyCvPdfContent } from "./cvPdf";

describe("normalizeCvStyle", () => {
  it("keeps the 4 current ids", () => {
    for (const s of CV_STYLES) expect(normalizeCvStyle(s.id)).toBe(s.id);
  });
  it("maps old saved ids: modern→modern, minimal→minimal, professional→executive", () => {
    expect(normalizeCvStyle("modern")).toBe("modern");
    expect(normalizeCvStyle("minimal")).toBe("minimal");
    expect(normalizeCvStyle("professional")).toBe("executive");
  });
  it("maps unknown or missing values to classic", () => {
    expect(normalizeCvStyle("fancy")).toBe("classic");
    expect(normalizeCvStyle(undefined)).toBe("classic");
    expect(normalizeCvStyle(null)).toBe("classic");
  });
  it("getCvStyle returns the full style for legacy ids", () => {
    expect(getCvStyle("professional").label).toBe("Executive");
  });
});

describe("CV_STYLES", () => {
  it("offers exactly the 4 styles with unique ids", () => {
    expect(CV_STYLES.map((s) => s.id)).toEqual(["classic", "modern", "minimal", "executive"]);
  });
});

describe("hexToRgb", () => {
  it("converts hex colours for jsPDF", () => {
    expect(hexToRgb("#1E3A5F")).toEqual([30, 58, 95]);
    expect(hexToRgb("#ffffff")).toEqual([255, 255, 255]);
  });
});

describe("sectionLayout", () => {
  const c = {
    ...emptyCvPdfContent(),
    summary: "Builds web apps.",
    skills: ["React"],
    projects: [{ name: "MockMate", description: "" }],
    languages: ["Urdu"],
  };
  it("skips empty sections and keeps one column for non-Modern styles", () => {
    expect(sectionLayout(c, "classic")).toEqual({
      sidebar: [],
      main: ["summary", "skills", "projects", "languages"],
    });
  });
  it("puts short list sections in the Modern sidebar", () => {
    expect(sectionLayout(c, "modern")).toEqual({
      sidebar: ["skills", "languages"],
      main: ["summary", "projects"],
    });
  });
});
