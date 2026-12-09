/**
 * Tests for the CV builder route helpers (server/routes/cvBuilder.ts).
 *
 * Pure functions only — no DB, no auth, no network.
 *
 * Run: pnpm test
 * Status: WRITTEN, NOT EXECUTED in this environment (no node_modules here).
 */
import { describe, expect, it } from "vitest";
import {
  assistUnconfiguredBody,
  countImportedFields,
  emptyBuilderContent,
  mapUploadedCvToBuilderContent,
  ownsDocument,
  parseIdParam,
  validateAssistInput,
  validateContent,
  validateCreateInput,
  validateImportInput,
} from "./cvBuilder.js";
import {
  CV_TEMPLATE_IDS,
  isValidTemplate,
  normalizeTemplate,
} from "../lib/cvTemplates.js";
import { CV_STYLES, normalizeCvStyle } from "../../../frontend/src/lib/cvStyles.js";

describe("parseIdParam", () => {
  it("accepts positive integers (string or string[])", () => {
    expect(parseIdParam("3")).toBe(3);
    expect(parseIdParam(["7"])).toBe(7);
  });
  it("rejects junk", () => {
    expect(parseIdParam("abc")).toBeNull();
    expect(parseIdParam("-1")).toBeNull();
    expect(parseIdParam("0")).toBeNull();
    expect(parseIdParam("1.5")).toBeNull();
  });
});

describe("ownsDocument", () => {
  it("is false for missing rows and other users' rows (no IDOR)", () => {
    expect(ownsDocument(null, 1)).toBe(false);
    expect(ownsDocument(undefined, 1)).toBe(false);
    expect(
      ownsDocument({ id: 1, userId: 2 } as never, 1)
    ).toBe(false);
    expect(ownsDocument({ id: 1, userId: 1 } as never, 1)).toBe(true);
  });
});

describe("isValidTemplate", () => {
  it("accepts the 4 new style ids", () => {
    for (const id of ["classic", "modern", "minimal", "executive"]) {
      expect(isValidTemplate(id)).toBe(true);
    }
  });
  it("still accepts the legacy 'professional' id", () => {
    expect(isValidTemplate("professional")).toBe(true);
  });
  it("rejects unknown values (incl. prototype keys)", () => {
    expect(isValidTemplate("fancy")).toBe(false);
    expect(isValidTemplate("toString")).toBe(false);
    expect(isValidTemplate(undefined)).toBe(false);
    expect(isValidTemplate(3)).toBe(false);
  });
});

describe("normalizeTemplate (old saved documents keep working)", () => {
  it("maps old ids to new ids", () => {
    expect(normalizeTemplate("modern")).toBe("modern");
    expect(normalizeTemplate("minimal")).toBe("minimal");
    expect(normalizeTemplate("professional")).toBe("executive");
  });
  it("maps unknown / missing values to classic", () => {
    expect(normalizeTemplate("fancy")).toBe("classic");
    expect(normalizeTemplate("constructor")).toBe("classic");
    expect(normalizeTemplate(null)).toBe("classic");
  });
  it("matches the client style list and mapping exactly", () => {
    expect([...CV_TEMPLATE_IDS]).toEqual(CV_STYLES.map((s) => s.id));
    for (const v of ["classic", "modern", "minimal", "executive", "professional", "fancy", undefined]) {
      expect(normalizeCvStyle(v)).toBe(normalizeTemplate(v));
    }
  });
});

describe("validateCreateInput", () => {
  it("defaults title and template", () => {
    const r = validateCreateInput({});
    expect(r.ok).toBe(true);
    expect(r.value).toEqual({ title: "Untitled CV", template: "classic" });
  });
  it("accepts new style ids and stores legacy ids as the new id", () => {
    expect(validateCreateInput({ template: "executive" }).value?.template).toBe("executive");
    expect(validateCreateInput({ template: "professional" }).value?.template).toBe("executive");
  });
  it("rejects bad titles and templates", () => {
    expect(validateCreateInput({ title: "" }).ok).toBe(false);
    expect(validateCreateInput({ title: "x".repeat(201) }).ok).toBe(false);
    expect(validateCreateInput({ template: "nope" }).ok).toBe(false);
    expect(validateCreateInput(null).ok).toBe(false);
  });
});

describe("validateContent", () => {
  const good = {
    fullName: "Ali",
    email: "a@b.c",
    phone: "",
    headline: "",
    summary: "Hi",
    targetRole: "Dev",
    skills: ["React"],
  };
  it("accepts a well-formed content object", () => {
    expect(validateContent(good).ok).toBe(true);
  });
  it("rejects non-objects and wrong shapes", () => {
    expect(validateContent(null).ok).toBe(false);
    expect(validateContent({ ...good, skills: "React" }).ok).toBe(false);
    expect(
      validateContent({ ...good, education: [{ nope: 1 }] }).ok
    ).toBe(false);
  });
});

describe("validateAssistInput", () => {
  it("accepts a valid assist request", () => {
    const r = validateAssistInput({
      section: "summary",
      userBullets: ["Built a todo app"],
      targetRole: "Dev",
    });
    expect(r.ok).toBe(true);
    expect(r.value?.section).toBe("summary");
  });
  it("rejects unknown sections, empty bullets, and bullet spam", () => {
    expect(
      validateAssistInput({ section: "nope", userBullets: ["x"] }).ok
    ).toBe(false);
    expect(
      validateAssistInput({ section: "summary", userBullets: [] }).ok
    ).toBe(false);
    expect(
      validateAssistInput({
        section: "summary",
        userBullets: Array.from({ length: 21 }, () => "x"),
      }).ok
    ).toBe(false);
  });
});

describe("assistUnconfiguredBody", () => {
  it("is honest about needing a provider", () => {
    const b = assistUnconfiguredBody();
    expect(b.error).toMatch(/AI/i);
    expect(b.hint).toContain("GEMINI_API_KEY");
  });
});

describe("mapUploadedCvToBuilderContent (Task 05 H-7 import)", () => {
  it("maps parsed fields into builder content, inventing nothing", () => {
    const content = mapUploadedCvToBuilderContent({
      name: "Ada Lovelace",
      email: "ada@example.com",
      phone: "+92 300 1234567",
      skills: ["React", "Python"],
      education: ["IUB", "FSc Pre-Engineering"],
      experienceYears: 3,
    });
    expect(content.fullName).toBe("Ada Lovelace");
    expect(content.email).toBe("ada@example.com");
    expect(content.phone).toBe("+92 300 1234567");
    expect(content.skills).toEqual(["React", "Python"]);
    expect(content.education).toEqual([
      { school: "IUB", degree: "", years: "" },
      { school: "FSc Pre-Engineering", degree: "", years: "" },
    ]);
    // Parsed years are kept as a factual, editable headline line.
    expect(content.headline).toBe("3 years of experience");
    // Nothing invented: no projects, no experience roles, no summary.
    expect(content.projects).toEqual([]);
    expect(content.experience).toEqual([]);
    expect(content.summary).toBe("");
  });

  it("uses the singular form for one year and no headline without years", () => {
    expect(
      mapUploadedCvToBuilderContent({
        name: null,
        email: null,
        phone: null,
        skills: [],
        education: [],
        experienceYears: 1,
      }).headline
    ).toBe("1 year of experience");
    expect(
      mapUploadedCvToBuilderContent({
        name: "A",
        email: null,
        phone: null,
        skills: [],
        education: [],
        experienceYears: null,
      }).headline
    ).toBe("");
  });

  it("returns empty content for a CV with no fields", () => {
    expect(mapUploadedCvToBuilderContent(null)).toEqual(
      emptyBuilderContent()
    );
    expect(mapUploadedCvToBuilderContent(undefined)).toEqual(
      emptyBuilderContent()
    );
  });
});

describe("countImportedFields", () => {
  it("counts only fields that actually hold data", () => {
    expect(
      countImportedFields({
        name: "Ada",
        email: null,
        phone: null,
        skills: ["React", "Python"],
        education: ["IUB"],
        experienceYears: 3,
      })
    ).toBe(5);
    expect(countImportedFields(null)).toBe(0);
    expect(
      countImportedFields({
        name: null,
        email: null,
        phone: null,
        skills: [],
        education: [],
        experienceYears: null,
      })
    ).toBe(0);
  });
});

describe("validateImportInput", () => {
  it("accepts a positive integer cvId", () => {
    expect(validateImportInput({ cvId: 7 })).toEqual({
      ok: true,
      value: { cvId: 7, reuse: false },
    });
  });
  it("rejects missing, non-integer, and non-positive cvIds", () => {
    expect(validateImportInput({}).ok).toBe(false);
    expect(validateImportInput({ cvId: "7" }).ok).toBe(false);
    expect(validateImportInput({ cvId: 0 }).ok).toBe(false);
    expect(validateImportInput({ cvId: -2 }).ok).toBe(false);
    expect(validateImportInput({ cvId: 1.5 }).ok).toBe(false);
    expect(validateImportInput(null).ok).toBe(false);
  });
});
