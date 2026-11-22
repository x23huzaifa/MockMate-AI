/**
 * In-memory fake for drizzle/db.js, shared by the auth route tests.
 *
 * Mirrors the pattern in server/routes/chat.test.ts: the DB is a plain
 * store (no MySQL, no env vars). `where()` really filters on eq()/and()
 * conditions (Batch F — needed for user-scoped and id-scoped selects);
 * a condition with no extractable eq pairs still matches everything.
 * Each test seeds at most one row per table for the auth flows; the
 * memory tables may hold several rows (filtering keeps them apart).
 *
 * What IS real: the routers, validation, token hashing/expiry,
 * bcrypt password checks, jose session signing, and the rate limiters
 * (reset them in beforeEach — see the test files).
 *
 * The mocked module exposes `__testStore` so tests can seed rows and
 * assert on the resulting state.
 */
import { getTableName } from "drizzle-orm";

export type FakeRow = Record<string, any>;

export interface FakeStore {
  users: FakeRow[];
  tokens: FakeRow[];
  auditLogs: FakeRow[];
  communicationProfiles: FakeRow[];
  memoryItems: FakeRow[];
  nextUserId: number;
  nextTokenId: number;
  nextAuditId: number;
  nextMemoryId: number;
}

export function createFakeStore(): FakeStore {
  return {
    users: [],
    tokens: [],
    auditLogs: [],
    communicationProfiles: [],
    memoryItems: [],
    nextUserId: 1,
    nextTokenId: 1,
    nextAuditId: 1,
    nextMemoryId: 1,
  };
}

function tableName(t: unknown): string {
  try {
    return getTableName(t as any);
  } catch {
    return "unknown";
  }
}

function rowsFor(store: FakeStore, table: unknown): FakeRow[] {
  const name = tableName(table);
  if (name === "users") return store.users;
  if (name === "password_reset_tokens") return store.tokens;
  if (name === "audit_logs") return store.auditLogs;
  if (name === "user_communication_profiles")
    return store.communicationProfiles;
  if (name === "user_memory_items") return store.memoryItems;
  return [];
}

function chain(rows: FakeRow[]) {
  const c: any = {
    _rows: [...rows],
    where(cond?: unknown) {
      // Batch F: where() now really filters on eq() conditions (the
      // same queryChunks extraction as the chat route tests), so
      // user-scoped and id-scoped selects return only matching rows.
      // A condition with no extractable eq pairs still matches
      // everything (the old no-op behaviour) — exotic conditions
      // (e.g. sql expressions) keep working.
      c._rows = c._rows.filter((row: FakeRow) => whereMatches(row, cond));
      return c;
    },
    orderBy() {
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

/**
 * Extract (column, value) pairs from a drizzle eq()/and() condition.
 * Drizzle eq(col, val) arrives as a SQL object whose queryChunks are
 * [{value:[""]}, column{name}, {value:[" = "]}, {value: val},
 * {value:[""]}]; and(...) nests one SQL per clause.
 */
function extractEqPairs(
  sql: any,
  out: Array<{ col: string; val: unknown }> = []
): Array<{ col: string; val: unknown }> {
  const chunks = sql?.queryChunks;
  if (!Array.isArray(chunks)) return out;
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    if (!c || typeof c !== "object") continue;
    if (Array.isArray(c.queryChunks)) {
      extractEqPairs(c, out);
      continue;
    }
    if (typeof c.name === "string") {
      for (let j = i + 1; j < chunks.length; j++) {
        const v = chunks[j];
        if (!v || typeof v !== "object") continue;
        if (Array.isArray(v.queryChunks)) break;
        if ("value" in v && !Array.isArray(v.value)) {
          out.push({ col: c.name, val: v.value });
          break;
        }
      }
    }
  }
  return out;
}

function whereMatches(row: FakeRow, cond: unknown): boolean {
  if (!cond) return true;
  return extractEqPairs(cond).every(
    ({ col, val }) => row[col] === val
  );
}

/**
 * Applies an update patch to one row. The only non-plain value the
 * auth routes set is the `sql` increment in bumpTokenVersion
 * (`tokenVersion + 1`): a non-number tokenVersion value means
 * "increment by one". Dates and plain values are assigned as-is.
 */
function applyPatch(row: FakeRow, patch: Record<string, any>): void {
  for (const [key, value] of Object.entries(patch)) {
    if (key === "tokenVersion" && typeof value !== "number") {
      row.tokenVersion = (row.tokenVersion ?? 0) + 1;
    } else {
      row[key] = value;
    }
  }
}

export function createFakeDb(): { db: any; __testStore: FakeStore } {
  const store = createFakeStore();
  const db: any = {
    select: () => ({
      from: (table: unknown) => chain(rowsFor(store, table)),
    }),
    insert: (table: unknown) => ({
      values: (v: Record<string, any>) => {
        const name = tableName(table);
        if (name === "users") {
          store.users.push({
            id: store.nextUserId++,
            tokenVersion: 0,
            emailVerifiedAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            ...v,
          });
        } else if (name === "password_reset_tokens") {
          store.tokens.push({
            id: store.nextTokenId++,
            createdAt: new Date(),
            ...v,
          });
        } else if (name === "audit_logs") {
          store.auditLogs.push({
            id: store.nextAuditId++,
            createdAt: new Date(),
            ...v,
          });
        } else if (name === "user_communication_profiles") {
          store.communicationProfiles.push({
            updatedAt: new Date(),
            ...v,
          });
        } else if (name === "user_memory_items") {
          store.memoryItems.push({
            id: store.nextMemoryId++,
            createdAt: new Date(),
            updatedAt: new Date(),
            ...v,
          });
        }
        return Promise.resolve([]);
      },
    }),
    update: (table: unknown) => ({
      set: (patch: Record<string, any>) => ({
        where(cond?: unknown) {
          for (const row of rowsFor(store, table)) {
            if (whereMatches(row, cond)) applyPatch(row, patch);
          }
          return Promise.resolve([]);
        },
      }),
    }),
    delete: (table: unknown) => ({
      where(cond?: unknown) {
        const rows = rowsFor(store, table);
        const kept = rows.filter((row) => !whereMatches(row, cond));
        rows.length = 0;
        rows.push(...kept);
        return Promise.resolve([]);
      },
    }),
    transaction: async (cb: (tx: unknown) => Promise<unknown>) => cb(db),
  };
  return { db, __testStore: store };
}
