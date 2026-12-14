/**
 * Tests for the CV upload route guards (Task 05: M-B9, L-2, L-5).
 *
 * Faked (same pattern as server/routes/chat.test.ts):
 * - drizzle/db.js → in-memory cvs store (no MySQL, no env vars)
 * - requireAuth → test double reading req.__testUser (401 when absent)
 * - multer → passthrough middleware; the test sets req.file directly
 * - node:fs/promises → mocked mkdir/writeFile/rm (asserts the ASYNC
 *   write path is used; nothing touches the real disk)
 * - cvParser.extractCvText → mock fn (real parseCvText is kept)
 *
 * What IS real: the router, detectCvType/isValidDocxArchive, the
 * rate limiter + quota checks, mapCvParseError, and the handler flow.
 *
 * Test limitation (documented, same as chat.test.ts): the fake db's
 * where() is a no-op, so per-user quota counting is asserted with a
 * store seeded ONLY with the test user's rows — the per-user filter
 * itself is the DB's job in production (eq(cvs.userId, userId)).
 *
 * Run: pnpm test
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mkdir, rm, writeFile } from "node:fs/promises";

vi.mock("../../drizzle/db.js", () => {
  const store = {
    cvs: [] as Record<string, any>[],
    nextId: 1,
  };
  function chain(rows: Record<string, any>[]) {
    const c: any = {
      _rows: [...rows],
      where() {
        return c;
      },
      orderBy() {
        c._rows = [...c._rows].sort((a, b) => b.id - a.id);
        return c;
      },
      limit(n: number) {
        c._rows = c._rows.slice(0, n);
        return c;
      },
      then(res: (v: unknown) => void) {
        return Promise.resolve(c._rows).then(res);
      },
    };
    return c;
  }
  const db = {
    select: () => ({
      from: () => chain(store.cvs),
    }),
    insert: () => ({
      values: (v: Record<string, any>) => {
        store.cvs.push({
          id: store.nextId++,
          userId: v.userId,
          originalFilename: v.originalFilename,
          storedPath: v.storedPath,
          mimeType: v.mimeType,
          fileSize: v.fileSize,
          status: v.status,
          parsedJson: v.parsedJson ?? null,
          userCorrectedJson: null,
          errorMessage: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        return Promise.resolve([]);
      },
    }),
    update: () => ({
      set: (patch: Record<string, any>) => ({
        where() {
          // Tests seed at most one live row per upload case; the
          // quota cases never reach an update.
          for (const r of store.cvs) Object.assign(r, patch);
          return Promise.resolve([]);
        },
      }),
    }),
    delete: () => ({
      where() {
        store.cvs.length = 0;
        return Promise.resolve([]);
      },
    }),
  };
  return { db, __cvsTestStore: store };
});

vi.mock("../middleware/requireAuth.js", () => ({
  requireAuth: (req: any, res: any, next: any) => {
    const u = req.__testUser;
    if (!u) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    req.user = u;
    next();
  },
}));

vi.mock("multer", () => {
  const fn: any = () => ({
    single: () => (_req: any, _res: any, next: any) => next(),
  });
  fn.memoryStorage = () => ({});
  fn.MulterError = class MulterError extends Error {
    code: string;
    constructor(code: string) {
      super(code);
      this.code = code;
    }
  };
  return { default: fn };
});

vi.mock("node:fs/promises", () => ({
  mkdir: vi.fn().mockResolvedValue(undefined),
  writeFile: vi.fn().mockResolvedValue(undefined),
  rm: vi.fn().mockResolvedValue(undefined),
}));

const mockExtractCvText = vi.fn();
vi.mock("../lib/cvParser.js", async (importOriginal) => {
  const orig = (await importOriginal()) as Record<string, unknown>;
  return {
    ...orig,
    extractCvText: (...args: any[]) => mockExtractCvText(...args),
  };
});

import router, {
  CV_MAX_COUNT_PER_USER,
  CV_MAX_TOTAL_BYTES_PER_USER,
  CV_PARSE_ERROR_MESSAGES,
  cvUploadLimiter,
  mapCvParseError,
  hasReadableCvText,
} from "./cvs.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function store() {
  const mod = (await import("../../drizzle/db.js")) as any;
  return mod.__cvsTestStore as {
    cvs: Record<string, any>[];
    nextId: number;
  };
}

function req(
  method: string,
  url: string,
  opts: { user?: any; file?: any } = {}
): any {
  return {
    method,
    url,
    params: {},
    query: {},
    body: {},
    cookies: {},
    headers: {},
    ip: "127.0.0.1",
    __testUser: opts.user,
    file: opts.file,
  };
}

function res(): any {
  const r: any = {
    statusCode: 200,
    body: null as any,
    headers: {} as Record<string, string>,
    status(c: number) {
      r.statusCode = c;
      return r;
    },
    json(o: any) {
      r.body = o;
      return r;
    },
    set(k: string, v: string) {
      r.headers[k] = v;
      return r;
    },
  };
  return r;
}

type RouterWithHandle = {
  handle: (
    req: unknown,
    res: unknown,
    next: (err?: unknown) => void
  ) => void;
};

function call(method: string, url: string, opts: any = {}): Promise<any> {
  return new Promise((resolve, reject) => {
    const r = res();
    const originalJson = r.json.bind(r);
    r.json = (o: any) => {
      originalJson(o);
      resolve(r);
      return r;
    };
    (router as unknown as RouterWithHandle).handle(
      req(method, url, opts),
      r,
      (err: any) => (err ? reject(err) : resolve(r))
    );
  });
}

/** Minimal stored (uncompressed) ZIP — same shape as cvFiles.test.ts. */
function buildZip(entryNames: string[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const name of entryNames) {
    const nameBuf = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    localParts.push(local);
    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);
    offset += local.length;
  }
  const cdSize = centralParts.reduce((n, p) => n + p.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entryNames.length, 8);
  eocd.writeUInt16LE(entryNames.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

const pdfFile = (size = 1000) => ({
  buffer: Buffer.from("%PDF-1.7 fake pdf content"),
  size,
  originalname: "resume.pdf",
});

const docxFile = (size = 1000) => ({
  buffer: buildZip(["[Content_Types].xml", "word/document.xml"]),
  size,
  originalname: "resume.docx",
});

const xlsxFile = () => ({
  buffer: buildZip(["[Content_Types].xml", "xl/workbook.xml"]),
  size: 1000,
  originalname: "resume.docx",
});

async function seedRows(n: number, fileSize: number) {
  const s = await store();
  for (let i = 0; i < n; i++) {
    s.cvs.push({
      id: s.nextId++,
      userId: 1,
      originalFilename: `old-${i}.pdf`,
      storedPath: `server/uploads/cvs/1/old-${i}.pdf`,
      mimeType: "application/pdf",
      fileSize,
      status: "ready",
      parsedJson: null,
      userCorrectedJson: null,
      errorMessage: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }
}

beforeEach(async () => {
  const s = await store();
  s.cvs.length = 0;
  s.nextId = 1;
  cvUploadLimiter.reset();
  mockExtractCvText.mockReset();
  mockExtractCvText.mockResolvedValue("John Doe\nJavaScript\n5 years");
  vi.mocked(mkdir).mockClear();
  vi.mocked(writeFile).mockClear();
  vi.mocked(rm).mockClear();
});

describe("POST / — upload guards (Task 05, M-B9 / L-2 / L-5)", () => {
  it("uploads a PDF via the async write path (201, ready)", async () => {
    const r = await call("POST", "/", {
      user: { id: 1 },
      file: pdfFile(),
    });
    expect(r.statusCode).toBe(201);
    expect(r.body.cv.status).toBe("ready");
    expect(r.body.cv.parsedJson).not.toBeNull();
    expect(vi.mocked(mkdir)).toHaveBeenCalledOnce();
    expect(vi.mocked(writeFile)).toHaveBeenCalledOnce();
    expect(vi.mocked(writeFile).mock.calls[0][1]).toBeInstanceOf(Buffer);
  });

  it("uploads a real DOCX archive (201)", async () => {
    const r = await call("POST", "/", {
      user: { id: 1 },
      file: docxFile(),
    });
    expect(r.statusCode).toBe(201);
    expect(r.body.cv.mimeType).toContain("wordprocessingml");
  });

  it("rejects an XLSX masquerading as DOCX (400, nothing written)", async () => {
    const r = await call("POST", "/", {
      user: { id: 1 },
      file: xlsxFile(),
    });
    expect(r.statusCode).toBe(400);
    expect(r.body.error).toContain("Only PDF and DOCX");
    expect(vi.mocked(writeFile)).not.toHaveBeenCalled();
    expect((await store()).cvs).toHaveLength(0);
  });

  it("rate-limits uploads: 10/hr/user, 11th → 429 with Retry-After", async () => {
    for (let i = 0; i < 10; i++) {
      const r = await call("POST", "/", {
        user: { id: 1 },
        file: pdfFile(),
      });
      expect(r.statusCode).toBe(201);
    }
    const limited = await call("POST", "/", {
      user: { id: 1 },
      file: pdfFile(),
    });
    expect(limited.statusCode).toBe(429);
    expect(limited.headers["Retry-After"]).toBeDefined();
    expect(limited.body.error).toContain("Too many CV uploads");
    // The 11th upload never wrote a file or a row.
    expect(vi.mocked(writeFile)).toHaveBeenCalledTimes(10);
    expect((await store()).cvs).toHaveLength(10);
  });

  it("enforces the 20-CV per-user quota (400)", async () => {
    expect(CV_MAX_COUNT_PER_USER).toBe(20);
    await seedRows(20, 1000);
    const r = await call("POST", "/", {
      user: { id: 1 },
      file: pdfFile(),
    });
    expect(r.statusCode).toBe(400);
    expect(r.body.error).toContain("CV limit reached");
    expect(vi.mocked(writeFile)).not.toHaveBeenCalled();
  });

  it("enforces the 100 MB total-storage quota (400)", async () => {
    expect(CV_MAX_TOTAL_BYTES_PER_USER).toBe(100 * 1024 * 1024);
    // 19 rows × 5.5 MB = 104.5 MB stored; +1 MB upload > 100 MB cap,
    // while the 20-row count quota is not yet hit.
    await seedRows(19, 5_500_000);
    const r = await call("POST", "/", {
      user: { id: 1 },
      file: pdfFile(1_000_000),
    });
    expect(r.statusCode).toBe(400);
    expect(r.body.error).toContain("Storage limit reached");
    expect(vi.mocked(writeFile)).not.toHaveBeenCalled();
  });

  it("maps a parser blow-up to a fixed safe message, never library text", async () => {
    mockExtractCvText.mockRejectedValueOnce(
      new Error("mammoth exploded: /secret/path.docx ENOENT boom")
    );
    const r = await call("POST", "/", {
      user: { id: 1 },
      file: docxFile(),
    });
    expect(r.statusCode).toBe(201);
    expect(r.body.cv.status).toBe("failed");
    expect(r.body.cv.errorMessage).toBe(CV_PARSE_ERROR_MESSAGES.docx);
    expect(r.body.cv.errorMessage).not.toContain("mammoth");
    expect(r.body.cv.errorMessage).not.toContain("/secret/path");
  });
});

describe("scanned / image-only CV (guide C-2)", () => {
  it("marks the CV failed with the clear 'no readable text' message", async () => {
    mockExtractCvText.mockResolvedValueOnce("   \n  12 \n ");
    const r = await call("POST", "/", { user: { id: 1 }, file: pdfFile() });
    expect(r.statusCode).toBe(201);
    expect(r.body.cv.status).toBe("failed");
    expect(r.body.cv.errorMessage).toBe(CV_PARSE_ERROR_MESSAGES.noText);
  });
  it("hasReadableCvText counts letters/digits in any script", () => {
    expect(hasReadableCvText("")).toBe(false);
    expect(hasReadableCvText("a b c")).toBe(false);
    expect(hasReadableCvText("Muhammad Huzaifa, BS Computer Science, React Node")).toBe(true);
    expect(hasReadableCvText("محمد حذیفہ کمپیوٹر سائنس کا طالب علم ہے اور ری ایکٹ جانتا ہے")).toBe(true);
  });
});

describe("mapCvParseError (Task 05, L-5)", () => {
  it("returns the fixed PDF/DOCX messages, never the thrown text", () => {
    const nasty = new Error("pdf-parse: invalid xref at /etc/passwd");
    expect(mapCvParseError(nasty, "pdf")).toBe(CV_PARSE_ERROR_MESSAGES.pdf);
    expect(mapCvParseError(nasty, "docx")).toBe(
      CV_PARSE_ERROR_MESSAGES.docx
    );
    expect(mapCvParseError(nasty, "pdf")).not.toContain("passwd");
  });
});

describe("DELETE /:id — async file removal (Task 05, L-5)", () => {
  it("removes the stored file with async rm and deletes the row", async () => {
    await seedRows(1, 1000);
    const r = await call("DELETE", "/1", { user: { id: 1 } });
    expect(r.statusCode).toBe(200);
    expect(r.body).toEqual({ ok: true });
    expect(vi.mocked(rm)).toHaveBeenCalledOnce();
    expect((await store()).cvs).toHaveLength(0);
  });
});
