/**
 * CV file helpers: magic-byte type detection, private storage paths, and
 * the ownership check used by every per-CV endpoint.
 *
 * All functions are pure (no DB, no env) and unit-testable.
 *
 * Security notes:
 * - File type is decided by magic bytes, never by extension or the
 *   client-supplied MIME type — a renamed .exe is rejected.
 * - The stored filename is random; the original filename is never used on
 *   disk (path traversal via originalname is impossible).
 * - The upload directory is never served statically. Files are reachable
 *   only through the authenticated /api/v1/cvs endpoints, which enforce
 *   per-row ownership (ownsCv) — no IDOR.
 */
import crypto from "node:crypto";
import path from "node:path";

/** 5 MB upload cap (multer enforces this; the route double-checks). */
export const CV_MAX_BYTES = 5 * 1024 * 1024;

/** Project-root-relative directory for stored CVs. Never served statically. */
export const CV_UPLOAD_ROOT = path.join("backend", "server", "uploads", "cvs");

/**
 * Turn a stored CV path (relative to the project root) into an absolute path.
 * Folder restructure (Dec 2026): uploads moved from server/uploads to
 * backend/server/uploads. CV rows saved BEFORE the move still say
 * "server/uploads/...", so those old paths are mapped to the new folder.
 */
export function resolveStoredPath(storedPath: string, root: string = process.cwd()): string {
  const normalized = storedPath.replace(/\\/g, "/");
  const fixed = normalized.startsWith("server/uploads/")
    ? `backend/${normalized}`
    : storedPath;
  return path.resolve(root, fixed);
}

export type CvFileType = "pdf" | "docx";

export const CV_MIME_TYPES: Record<CvFileType, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

export const CV_FILE_EXTENSIONS: Record<CvFileType, string> = {
  pdf: "pdf",
  docx: "docx",
};

/**
 * Detect a CV file type from its first bytes:
 * - PDF  → starts with "%PDF"  (0x25 0x50 0x44 0x46)
 * - DOCX → a zip container "PK\x03\x04" (0x50 0x4B 0x03 0x04)
 * Returns null for anything else (including short/empty buffers).
 *
 * NOTE (Task 05, L-2): the ZIP magic alone only proves "some ZIP" —
 * an XLSX, JAR or APK would pass this gate. A "docx" result MUST be
 * confirmed with `isValidDocxArchive()` (below) before the file is
 * accepted; the upload route does that, and mammoth is the final
 * backstop (a non-Word ZIP that slips through still fails parsing
 * with a fixed safe message, never a crash).
 */
export function detectCvType(buffer: Buffer): CvFileType | null {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;
  const isPdf =
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46;
  if (isPdf) return "pdf";
  const isZip =
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04;
  if (isZip) return "docx";
  return null;
}

/**
 * Task 05 (L-2): verify a ZIP buffer is actually a DOCX document.
 *
 * A real DOCX is an OOXML package: the ZIP central directory must list
 * both `word/document.xml` (the document body) and
 * `[Content_Types].xml` (the package manifest). An XLSX lists
 * `xl/workbook.xml` instead, a JAR lists `META-INF/MANIFEST.MF`, an
 * APK lists `AndroidManifest.xml` — all fail this check even though
 * they share the `PK\x03\x04` magic.
 *
 * Implemented without a new dependency: the End Of Central Directory
 * record (signature `PK\x05\x06`, searched backwards from the end of
 * the buffer, max 64 KiB comment) gives the central-directory offset
 * and entry count, then each central-directory entry (`PK\x01\x02`)
 * yields its filename. No decompression happens here — listing names
 * is enough to prove the package shape; mammoth still parses the
 * content and rejects anything malformed.
 *
 * Returns false for non-ZIP buffers, truncated archives, and ZIPs
 * missing either required entry.
 */
export function isValidDocxArchive(buffer: Buffer): boolean {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) return false;

  // --- Find the End Of Central Directory record -------------------------
  // EOCD is 22 bytes + an optional comment (0–65535 bytes), so it sits
  // within the last 65557 bytes of the file.
  const EOCD_SIG = 0x06054b50;
  const searchStart = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= searchStart; i--) {
    if (buffer.readUInt32LE(i) === EOCD_SIG) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return false;

  const entryCount = buffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  if (
    entryCount === 0 ||
    cdOffset >= buffer.length ||
    cdOffset + cdSize > buffer.length
  ) {
    return false;
  }

  // --- Walk the central directory, collecting entry names ---------------
  const CD_SIG = 0x02014b50;
  const names = new Set<string>();
  let offset = cdOffset;
  for (let n = 0; n < entryCount; n++) {
    if (offset + 46 > buffer.length) return false;
    if (buffer.readUInt32LE(offset) !== CD_SIG) return false;
    const nameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    const nameStart = offset + 46;
    if (nameStart + nameLen > buffer.length) return false;
    names.add(buffer.toString("utf8", nameStart, nameStart + nameLen));
    offset = nameStart + nameLen + extraLen + commentLen;
  }

  return names.has("word/document.xml") && names.has("[Content_Types].xml");
}

/**
 * Build the private stored path for an upload:
 *   backend/server/uploads/cvs/<userId>/<random-uuid>.<ext>
 * Per-user directory, random filename — the original filename never appears.
 */
export function buildStoredPath(userId: number, type: CvFileType): string {
  const filename = `${crypto.randomUUID()}.${CV_FILE_EXTENSIONS[type]}`;
  return path.join(CV_UPLOAD_ROOT, String(userId), filename);
}

/**
 * Ownership check for per-CV endpoints. A type guard: after
 * `if (!ownsCv(row, userId)) → 404`, the row is known non-null.
 * Callers answer 404 identically for "not found" and "not mine"
 * (no IDOR information leak).
 */
export function ownsCv(
  cv: { userId: number } | null | undefined,
  userId: number
): cv is { userId: number } {
  return !!cv && cv.userId === userId;
}
