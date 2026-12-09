# MockMate AI — frontend/backend restructure (9 Dec 2026)

Source: `~/workspace/projects/mockmate-latest/mockmate/mockmate` (active project, not modified).
Working copy: `~/workspace/projects/mockmate-restructure/mockmate`.
Excluded from copy/zip: `.env`, `.git`, `node_modules`, `dist`, `dist-server`, `server/uploads`.
Nothing in the project was run, installed, built or tested (security execution-risk check). Verification was static only.

## Moved
| Old | New |
|---|---|
| `client/src/` | `frontend/src/` |
| `index.html` | `frontend/index.html` |
| `public/` | `frontend/public/` |
| `vite.config.ts` | `frontend/vite.config.ts` |
| `server/` | `backend/server/` (same subfolders: _core, ai, lib, middleware, routes) |
| `drizzle/` | `backend/drizzle/` |
| `drizzle.config.ts` | `backend/drizzle.config.ts` |
| `scripts/` | `backend/scripts/` |
| `shared/` | unchanged (root) |

Server→drizzle (`../../drizzle/...`), drizzle→server (`../server/...`), scripts→server/drizzle and frontend→shared (`../../../shared/...`) imports needed NO change because their relative positions stayed the same.

## Edited files
- `package.json` — scripts: `dev` → `tsx watch backend/server/_core/index.ts`; `start` → `node dist-server/backend/server/_core/index.js`; `seed:admin` → `tsx backend/scripts/seed-admin.ts`; `build` → `vite build --config frontend/vite.config.ts && ...`; `db:generate` / `db:migrate` → add `--config backend/drizzle.config.ts`.
- `tsconfig.json` — include list → `frontend`, `backend`, `shared`, vitest files.
- `tsconfig.server.json` — include → `backend/server`, `backend/drizzle`, `shared` (output now `dist-server/backend/server/...`).
- `frontend/vite.config.ts` — `root` = frontend folder, `publicDir`, `build.outDir` = `<project>/dist` (unchanged output place), `emptyOutDir`, `server.fs.allow` = project root (for `../shared`).
- `frontend/index.html` — script src `/client/src/main.tsx` → `/src/main.tsx`.
- `backend/server/_core/index.ts` — dev Vite server uses `configFile: frontend/vite.config.ts`; dev index.html read from `frontend/index.html`. Production still serves `<project>/dist`.
- `backend/server/routes/liveInterview.ts`, `backend/server/routes/liveVoice.ts` — shared import `../../shared/` → `../../../shared/`.
- `backend/server/routes/cvBuilder.test.ts` — import `../../client/src/lib/cvStyles.js` → `../../../frontend/src/lib/cvStyles.js`.
- `backend/server/lib/migrations.test.ts` — migrations dir → `backend/drizzle/migrations`.
- `backend/drizzle.config.ts` — schema/out → `./backend/drizzle/...` (paths relative to project root, where pnpm runs).
- `backend/server/lib/cvFiles.ts` — `CV_UPLOAD_ROOT` → `backend/server/uploads/cvs`; new `resolveStoredPath()` maps old DB paths `server/uploads/...` to `backend/server/uploads/...`.
- `backend/server/lib/answerAudio.ts` — `ANSWER_UPLOAD_ROOT` → `backend/server/uploads/answers` (+ comment).
- `backend/server/routes/cvs.ts` — uses `resolveStoredPath()`.
- `backend/server/routes/cvBuilder.ts` — uses `resolveStoredPath()`; removed now-unused `path` import.
- `backend/server/routes/answerAudio.ts` — comment path only.
- `.gitignore` — adds `backend/server/uploads/` (old `server/uploads/` kept).
- `README.md` — structure note at top (Roman Urdu + English) and updated paths.
- `CODE-MAP.md` — paths updated to new folders.

Not changed: `mockmate.bat` (layout independent), `vitest.config.ts`, `vitest.setup.ts`, `playwright.config.ts`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `LEGACY.md` (history). `mockmate-full-fix.patch` kept but uses OLD paths — do not apply it again.

## Static check
Python resolver over all .ts/.tsx/.mjs relative imports / vi.mock / dynamic imports: 749 checked, 0 unresolved.
