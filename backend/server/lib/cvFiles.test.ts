/**
 * Unit tests for server/lib/cvFiles.ts:
 * - magic-byte type detection (bytes decide, never the extension)
 * - private stored-path construction
 * - ownsCv — the authorization decision behind GET/PATCH/DELETE /:id
 *   (route-level IDOR behavior is additionally verified manually on the PC;
 *   see TESTING.md)
 */
import { describe, expect, it } from "vitest";
import {
  buildStoredPath,
  CV_MAX_BYTES,
  detectCvType,
  isValidDocxArchive,
  ownsCv,
} from "./cvFiles.js";

describe("detectCvType", () => {
  it("detects PDF by %PDF magic bytes", () => {
    expect(
      detectCvType(Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]))
    ).toBe("pdf");
  });

  it("detects DOCX by zip PK\\x03\\x04 magic bytes", () => {
    expect(
      detectCvType(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]))
    ).toBe("docx");
  });

  it("rejects a renamed executable (MZ header, .pdf extension irrelevant)", () => {
    // bytes decide — a .exe renamed to .pdf is still rejected
    expect(detectCvType(Buffer.from([0x4d, 0x5a, 0x90, 0x00]))).toBeNull();
  });

  it("rejects plain text and random bytes", () => {
    expect(detectCvType(Buffer.from("hello world"))).toBeNull();
    expect(detectCvType(Buffer.from([0x00, 0x01, 0x02, 0x03]))).toBeNull();
  });

  it("rejects short and empty buffers", () => {
    expect(detectCvType(Buffer.from([0x25, 0x50]))).toBeNull();
    expect(detectCvType(Buffer.alloc(0))).toBeNull();
  });

  it("exposes the 5 MB cap", () => {
    expect(CV_MAX_BYTES).toBe(5 * 1024 * 1024);
  });
});

describe("buildStoredPath", () => {
  it("builds user-scoped random paths without the original filename", () => {
    const a = buildStoredPath(7, "pdf");
    const b = buildStoredPath(7, "pdf");
    expect(a).not.toBe(b); // random per upload
    expect(a).toContain("7"); // user-scoped directory
    expect(a.endsWith(".pdf")).toBe(true);
    expect(a).not.toContain("resume"); // original name never leaks
    expect(a).not.toContain("..");
  });

  it("uses the docx extension for docx files", () => {
    expect(buildStoredPath(3, "docx").endsWith(".docx")).toBe(true);
  });
});

describe("ownsCv (PATCH/GET/DELETE authorization)", () => {
  it("allows the owning user", () => {
    expect(ownsCv({ userId: 1 }, 1)).toBe(true);
  });

  it("denies another user's CV (no IDOR)", () => {
    expect(ownsCv({ userId: 2 }, 1)).toBe(false);
  });

  it("denies missing rows", () => {
    expect(ownsCv(null, 1)).toBe(false);
    expect(ownsCv(undefined, 1)).toBe(false);
  });
});

/**
 * Task 05 (L-2): a minimal stored (uncompressed) ZIP builder, so the
 * DOCX archive check can be tested without a fixture file or a zip
 * library. Entries carry empty bodies — listing names is all the
 * validator reads.
 */
function buildZip(entryNames: string[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const name of entryNames) {
    const nameBuf = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0, 6); // flags
    local.writeUInt16LE(0, 8); // method: stored
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    localParts.push(local);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42); // local header offset
    nameBuf.copy(central, 46);
    centralParts.push(central);

    offset += local.length;
  }
  const cdStart = offset;
  const cdSize = centralParts.reduce((n, p) => n + p.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entryNames.length, 8);
  eocd.writeUInt16LE(entryNames.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(cdStart, 16);
  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

describe("isValidDocxArchive (Task 05, L-2)", () => {
  const DOCX_ENTRIES = [
    "[Content_Types].xml",
    "word/document.xml",
    "word/styles.xml",
  ];

  it("accepts a real DOCX package shape", () => {
    expect(isValidDocxArchive(buildZip(DOCX_ENTRIES))).toBe(true);
  });

  it("rejects an XLSX (same ZIP magic, different entries)", () => {
    // Magic-byte detection alone calls this "docx" — the archive
    // check is what stops it.
    const xlsx = buildZip(["[Content_Types].xml", "xl/workbook.xml"]);
    expect(detectCvType(xlsx)).toBe("docx");
    expect(isValidDocxArchive(xlsx)).toBe(false);
  });

  it("rejects a ZIP missing word/document.xml", () => {
    expect(
      isValidDocxArchive(buildZip(["[Content_Types].xml", "word/styles.xml"]))
    ).toBe(false);
  });

  it("rejects a ZIP missing [Content_Types].xml", () => {
    expect(isValidDocxArchive(buildZip(["word/document.xml"]))).toBe(false);
  });

  it("rejects a JAR-like ZIP", () => {
    expect(
      isValidDocxArchive(buildZip(["META-INF/MANIFEST.MF", "com/x/Main.class"]))
    ).toBe(false);
  });

  it("rejects non-ZIP buffers and truncated archives", () => {
    expect(isValidDocxArchive(Buffer.from("%PDF-1.7"))).toBe(false);
    expect(isValidDocxArchive(Buffer.alloc(0))).toBe(false);
    const full = buildZip(DOCX_ENTRIES);
    expect(isValidDocxArchive(full.subarray(0, full.length - 30))).toBe(false);
    expect(isValidDocxArchive(full.subarray(0, 10))).toBe(false);
  });
});
