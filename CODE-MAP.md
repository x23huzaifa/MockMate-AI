# CODE-MAP — where everything is in MockMate AI

A plain guide for reading the code (written for the FYP viva, 2026-11-29).
Every source file starts with a short comment saying what it does; the
line next to each file below is taken from that comment.

## The big picture (3 parts)

| Part | Folder | What it is |
|---|---|---|
| Website (what you see) | `frontend/src/` | React + TypeScript pages, built by Vite |
| Server (the brain) | `backend/server/` | Express REST API on port 3100 (`/api/v1/...`) + one WebSocket for the voice call |
| Database | `backend/drizzle/` | MySQL / MariaDB tables (`schema.ts`) and the SQL that creates them (`migrations/`) |
| Shared | `shared/` | Small helpers both sides use (e.g. Hindi-letters → Urdu-letters) |

Gemini (Google AI) only writes Sara's words, the per-answer feedback and the
English check. Everything else — login, CV reading, the interview flow,
scores, jobs, skill gap, CV Builder, saving — is our own code. Without a
Gemini key the app still works in "Template mode" (simple built-in replies).

## How ONE interview flows through the code

1. **Sign in** — `frontend/src/pages/Login.tsx` → `POST /api/v1/auth/login`
   (`backend/server/routes/auth.ts`). The server checks the password with bcrypt
   (`backend/server/lib/password.ts`) and sets a login cookie (`backend/server/lib/auth.ts`).
2. **Start screen** — `frontend/src/pages/LiveInterview.tsx`. He picks how to
   talk (Voice / Text / Both), a mode (Coach / Real / Learn to speak /
   Friend chat — `components/interview/ModeCards.tsx`) and a job role.
3. **Upload CV** — `onFile()` in `LiveInterview.tsx` → `POST /api/v1/cvs`
   (`backend/server/routes/cvs.ts`). The file is saved on disk and its text is read
   by `backend/server/lib/cvParser.ts` (name, email, skills, education, projects).
4. **Session created** — `beginInterview()` → `POST /api/v1/live-interview/sessions`
   (`backend/server/routes/liveInterview.ts`). The mode and role are kept in the
   session title, so a page refresh can resume it (`GET /sessions/:id`).
5. **Sara talks** —
   - *Text*: `runTurn()` → `POST /sessions/:id/turn`. The server builds Sara's
     instructions (`buildTextSystemInstruction()` in `backend/server/lib/liveInterview.ts`:
     persona + mode line + role line + his CV) and streams Gemini's reply
     back word by word. Each line is saved in `chat_messages`
     (`backend/server/lib/liveInterviewStore.ts`). Any Hindi letters are turned
     into Urdu letters first (`shared/urduScript.ts`).
   - *Voice*: `startLiveCall()` → `frontend/src/lib/liveVoiceCall.ts` opens a
     WebSocket to `backend/server/routes/liveVoice.ts`, which relays audio to
     Gemini Live (`backend/server/ai/geminiLive.ts`) and saves the transcript.
   - The right-hand cards (timer, live tip, CV skills, quick phrases) are
     `components/interview/InterviewSidebar.tsx`; the message box is
     `components/interview/ChatComposer.tsx` (Enter sends, Shift+Enter = new line).
6. **Finish** — `finish()` → `POST /sessions/:id/finish`. `buildEndResult()`
   in `backend/server/routes/liveInterview.ts` makes the result within 20 seconds:
   target role, skill gap, job ideas (`backend/server/lib/jobDiscovery.ts`),
   speaking stats (`backend/server/lib/speechMetrics.ts`), feedback per answer
   (`backend/server/lib/answerFeedback.ts`) and, in Real mode, the English check
   (`backend/server/lib/englishCheck.ts`). If Gemini is slow, a template answer is
   used and labelled honestly. The result is saved in `live_interview_results`.
7. **Results** — `loadResults()` shows score cards (`components/interview/ResultParts.tsx`,
   numbers from `lib/resultScores.ts`), jobs, skill gap, feedback, a PDF
   download (`lib/resultsPdf.ts`) and the progress chart (`components/ProgressChart.tsx`).
8. **History & streak** — `GET /api/v1/live-interview/results` lists past
   interviews; `GET /api/v1/practice-streak` (`backend/server/routes/practiceStreak.ts`)
   counts the days in a row he practised.
9. **CV Builder** — `frontend/src/pages/CvBuilder.tsx` ↔ `backend/server/routes/cvBuilder.ts`:
   fills a new CV from his uploaded CV, photo, 4 styles, AI writing help
   (8 s per model / 12 s total, then a plain tidy-up), PDF via `lib/cvPdf.ts`.

## Tests

- `pnpm test` — all unit/integration tests (files ending in `.test.ts` / `.test.tsx`).
- `pnpm e2e` — one browser test (`e2e/smoke.e2e.ts`): register → upload → text interview → results. Start `pnpm dev` first.

## Every source file

### `frontend/src/`

- `App.tsx` — App shell: auth provider + route table.
- `main.tsx` — Browser entry point: starts React, wraps the app in the router and the light/dark theme, and draws it into <div id="root"> in frontend/index.html.
- `vite-env.d.ts` — / <reference types="vite/client" />

### `frontend/src/components/`

- `AccountMenu.tsx` — Icon-only account menu (2026-11-21 strip-down).
- `AnswerReplay.tsx` — Answer replay — after a VOICE interview, lists the answers that have a recording, each with a native audio player and a Delete button.
- `AppShell.tsx` — Protected app shell — stripped down (2026-11-21).
- `BrandLogo.tsx` — MockMate brand (2026-11-23, final logo "mm-10" picked by the user).
- `ConfirmModal.tsx` — ConfirmModal — in-app confirmation dialog (Task 05, M-B27).
- `ErrorBoundary.tsx` — Error boundary: if any page crashes while drawing, show a friendly "something went wrong" card instead of a blank white screen.
- `HeroTitle.tsx` — The headline "MockMate interviews that feel real" (2026-11-29, Huzaifa): - smaller than before (readable at 375 px wide); - "MockMate" in the mm-10 logo gradien…
- `PasswordField.tsx` — Password input with a Show / Hide button and an inline error line.
- `PracticeStreak.tsx` — Practice streak badge + gentle in-app reminder.
- `ProgressChart.tsx` — Simple line chart of the readiness score over past interviews (inline SVG, no chart library).
- `PublicNav.tsx` — Old name kept so the remaining pages (forgot / reset password, verify email, privacy, terms, 404) need no edits: it is now just the shared site header (2026-11-…
- `PublicPage.tsx` — Frame for the simple pages (auth forms + info pages): header, page content, thin footer.
- `SiteFooter.tsx` — The footer used on every page (2026-11-23 brand update): a thin brand gradient line, the logo + one-line description, three short link columns (Product / Compan…
- `SiteHeader.tsx` — The one header used on every page (2026-11-21 redesign).
- `TextField.tsx` — Labelled text input (or textarea) with an inline error line.
- `ThemeIconButton.tsx` — Icon-only light/dark switch for the full-screen pages (live interview + landing).
- `Toaster.tsx` — Shows the toast messages from lib/toast.ts at the bottom centre of the screen.

### `frontend/src/components/interview/`

- `ChatComposer.tsx` — The message box pinned to the bottom of the interview (like WhatsApp / ChatGPT).
- `InterviewSidebar.tsx` — The card stack next to the interview chat (desktop) or in the "Tips & info" drawer (phone).
- `ModeCards.tsx` — The 4 mode cards on the start screen (Coach / Real / Learn / Friend) and the job role box.
- `ResultParts.tsx` — Results screen pieces (2026-11-29): the row of score cards, the "better than last time" line, and a simple skeleton loader that is shown while anything is loadi…
- `SaraHeader.tsx` — Sara's small header during the interview: a little orb, her name and what she is doing right now (listening / speaking / thinking).

### `frontend/src/lib/`

- `answerRecorder.ts` — Answer recorder — records the candidate's voice for ONE answer with the browser's MediaRecorder, then uploads it so he can replay it later.
- `api.ts` — Shared API helper for the SPA (Task 05, M-B18) — the SINGLE fetch helper.
- `auth.tsx` — Auth state for the SPA.
- `composer.ts` — Rules for the chat box at the bottom of the interview (2026-11-29).
- `connectivity.ts` — Online / offline detection.
- `cvAutofill.ts` — CV Builder auto-fill helpers (pure, unit-tested).
- `cvPdf.ts` — Real PDF export for the CV Builder — one layout per CV style.
- `cvPhoto.ts` — CV photo helpers for the CV Builder.
- `cvSkills.ts` — CV Builder helpers (guide C-5, 2026-11-27).
- `cvStyles.ts` — CV styles — the single list of the 4 looks the CV Builder offers.
- `emailSetup.ts` — Small helpers for the "email is not set up" case (fix 2026-11-29).
- `hiddenRoutes.ts` — Routes removed by the 2026-11-21 strip-down.
- `interviewExtras.ts` — Small pure helpers added on 29 Nov 2026 (QA fixes), kept in their own file so LiveInterview.tsx stays readable: - interview mode picker (voice only / text only …
- `interviewSidebar.ts` — Helpers for the right-hand cards next to the interview (2026-11-29): the live tip, the "Your CV skills" checklist, the quick phrases and the question count.
- `learnLinks.ts` — Free learning links for a skill (guide C-3).
- `liveInterview.ts` — Live interview — client-side pure helpers (no DOM, unit-tested).
- `liveInterviewApi.ts` — Live interview network calls.
- `liveVoiceCall.ts` — The browser side of the live voice call.
- `micErrors.ts` — Turns a microphone error from getUserMedia() into a clear message with steps to fix it.
- `pcm.ts` — Audio format helpers for the live voice call — pure, no browser APIs.
- `practiceStreak.ts` — Practice streak — text for the small streak badge and reminder banner.
- `progressChart.ts` — Maths for the progress chart: turns saved interview results into the x/y points of an SVG line.
- `query.ts` — URL query-string helpers for the token pages (VerifyEmail, ResetPassword — Task 05, H-5).
- `resultScores.ts` — Score cards on the results screen (2026-11-29).
- `resultsPdf.ts` — Download the end-of-interview results as a PDF (jsPDF, text-based A4, Helvetica — same approach as cvPdf.ts).
- `startStep.ts` — Clickable "Three steps" on the landing page (2026-11-29).
- `toast.ts` — Tiny toast store: any code can call showToast("Saved", "ok") and the <Toaster /> component shows it at the bottom of the screen.

### `frontend/src/pages/`

- `About.tsx` — About page (2026-11-21 rework) — what MockMate AI is now, who built it, how it works under the hood, and the honest limits.
- `Admin.tsx` — Admin panel (/admin) — rendered only for role === "admin" (see AdminRoute in App.tsx; non-admins get a "Not authorized" page, never a redirect).
- `Contact.tsx` — Contact page (2026-11-21 redesign: same clean card + inline errors as Login / Register).
- `CvBuilder.tsx` — AI CV Builder (protected page, inside the slim AppShell).
- `CvPreview.tsx` — CV paper preview + style thumbnails for the CV Builder.
- `Features.tsx` — Features page (2026-11-21 rework).
- `Footer.tsx` — Old name kept for the pages that still import it: now the shared thin site footer (About · Contact · Privacy · Terms · GitHub).
- `ForgotPassword.tsx` — Forgot-password page (Task 05, H-5).
- `Help.tsx` — Help page: easy answers to common questions — uploading a CV, the 4 interview modes, the 3 ways to talk, the microphone, internet, results and Urdu.
- `HowItWorks.tsx` — How it works (2026-11-21 rework): the four honest steps of the live-interview flow, nothing about the hidden modules.
- `Landing.tsx` — Public landing page (/) — what a visitor sees before signing in.
- `LiveInterview.tsx` — Live interview (/live-interview, protected) — the app's main experience.
- `Login.tsx` — Sign-in page (2026-11-21 redesign: centred card, MockMate logo, show/hide password, inline field errors, spinner on the button).
- `NotFound.tsx` — 404 page (Task 05, L-8).
- `Privacy.tsx` — Public privacy policy (/privacy).
- `Profile.tsx` — Profile dashboard (/profile, protected) — login lands here; overview, interviews, CVs, saved jobs and profile settings from real account data.
- `Register.tsx` — Registration page (2026-11-21 redesign: same centred card as Login, show/hide password, inline field errors, spinner on the button).
- `ResetPassword.tsx` — Password reset page (Task 05, H-5).
- `Settings.tsx` — Settings page (/settings) for a logged-in user.
- `Terms.tsx` — Public terms of use (/terms).
- `VerifyEmail.tsx` — Email verification page (Task 05, H-5).
- `theme.ts` — Phase 8 design tokens + light/dark theme system — MockMate AI.

### `backend/drizzle/`

- `db.ts` — Drizzle ORM client over a mysql2 connection pool.
- `schema.ts` — Database tables (MySQL / MariaDB) described in TypeScript with Drizzle.

### `backend/scripts/`

- `seed-admin.ts` — Seed (or promote) the admin account — Task 08 (C-3, Option A).

### `backend/server/_core/`

- `env.ts` — Environment validation — runs at server startup.
- `index.ts` — MockMate AI — server entry point.

### `backend/server/ai/`

- `chatProvider.ts` — AI career chat via Google Gemini.
- `config.ts` — Gemini provider configuration — pure, testable reader.
- `errors.ts` — Typed AI provider errors.
- `evaluationService.ts` — Evaluation service — Phase 3 (evaluation layer).
- `feedbackTemplates.ts` — Per-dimension feedback sentence templates (Phase D).
- `geminiLive.ts` — Gemini Live API connection (real-time voice in, voice out).
- `geminiProvider.ts` — Google Gemini implementation of the interview AI interfaces (backend/server/ai/types.ts).
- `index.ts` — AI provider wiring.
- `liveInterviewProvider.ts` — Live interview AI calls via Google Gemini (free tier, server-side key).
- `modelFallback.ts` — Automatic Gemini model fallback (fix 2026-11-22).
- `skillsAgent.ts` — Skills Agent — targeted drills, one skill at a time.
- `speechGate.ts` — Speech gate — our own "is he talking?" detector for the live call.
- `templateProvider.ts` — Template-based question provider + heuristic answer evaluator.
- `types.ts` — AI provider interfaces for the interview loop.

### `backend/server/lib/`

- `adminGuards.ts` — Pure guards for admin role changes — no DB, no env, unit-testable.
- `adminSeed.ts` — Out-of-band admin provisioning (Task 08, C-3 — Option A).
- `adminStats.ts` — Admin Stats tab (guide D-2, 2026-11-27): counts only — never transcripts, answers, CV text or emails (same privacy rule as the rest of /admin).
- `answerAudio.ts` — Answer replay storage — one recorded audio clip per interview answer, kept on THIS computer's disk (never in the database, never in the cloud): backend/server/uploads/a…
- `answerFeedback.ts` — Per-answer feedback and speaking numbers for the end screen (fix 2026-11-29, QA P1: the end screen had no feedback per answer and the speech metrics code was no…
- `audit.ts` — Audit log writer — records admin/security-relevant actions.
- `auth.ts` — JWT session tokens (HS256) via jose, signed with ENV.JWT_SECRET.
- `communicationProfile.ts` — Communication profile (Batch F) — how the AI should talk to this user.
- `conversation.ts` — Conversational interviewer — Task 09 (FREE version).
- `cvFiles.ts` — CV file helpers: magic-byte type detection, private storage paths, and the ownership check used by every per-CV endpoint.
- `cvParser.ts` — CV text extraction + rules-based field parsing.
- `cvSections.ts` — CV Builder auto-fill: read the SECTIONS of an uploaded CV's text (Summary, Experience, Projects, Education, Skills, Languages, Certifications) plus the headline…
- `cvTemplates.ts` — CV Builder template (style) ids — server side.
- `cvValidation.ts` — Validators for PATCH /api/v1/cvs/:id correction bodies.
- `email.ts` — Transactional email (Task 05, H-5) — generic SMTP via nodemailer.
- `englishCheck.ts` — "English check" for the Real interview mode (2026-11-29).
- `interviewGuards.ts` — Ownership guards for interview resources.
- `interviewState.ts` — Interview session state machine.
- `interviewValidation.ts` — Pure input validators for job profiles and interviews.
- `jobDiscovery.ts` — Job discovery — Task 09 onboarding chat (FREE version).
- `languages.ts` — Language registry for MockMate AI (Phase D — Pakistan-first).
- `liveInterview.ts` — Live interview — pure logic (no DB, no network).
- `liveInterviewStore.ts` — Live interview persistence — thin data access, no logic.
- `memory.ts` — Conversation memory (Batch F) — explicit, user-owned, deletable.
- `notifications.ts` — In-app notifications (Task 05, H-10).
- `password.ts` — Password hashing with bcryptjs (pure JS, 12 salt rounds).
- `pdfParse.d.ts` — pdf-parse ships no TypeScript declarations and DefinitelyTyped has none.
- `pdfTextFallback.ts` — Simple PDF text fallback (fix 2026-11-22).
- `practiceStreak.ts` — Daily practice streak — pure logic (no DB, no network).
- `practiceStreakStore.ts` — Practice streak data access — one small query, no logic.
- `profileStore.ts` — Communication-profile + memory storage (Batch F).
- `progress.ts` — Progress aggregation — pure functions over rows fetched from the DB.
- `rateLimit.ts` — Tiny in-memory fixed-window rate limiters.
- `reportScores.ts` — Task 08 (N-1): honest presentation of evaluation scores.
- `resumeTailoring.ts` — Resume tailoring — CV + job description, computed locally.
- `roleCoherence.ts` — Role / CV coherence — Task 10, issue #1.
- `skillMatch.ts` — Whole-word skill matching (guide C-3, verified 2026-11-27).
- `speechMetrics.ts` — Speech metrics computed from an answer's text only.
- `staleEvaluatingSweeper.ts` — Stale-`evaluating` sweeper (Task 05, H-8).
- `templateCoach.ts` — Template interviewer helpers (used only when there is no Gemini key — the viva fallback).
- `trustProxy.ts` — Task 08 (M-B6): safe parsing of the TRUST_PROXY environment setting.
- `validation.ts` — Pure input validators for the auth endpoints.

### `backend/server/middleware/`

- `asyncHandler.ts` — Wraps async Express route handlers.
- `errorHandler.ts` — Central error-handling middleware (Task 05, M-B14).
- `originCheck.ts` — Origin/Referer validation for state-changing API requests (Task 05, M-B5).
- `requireAdmin.ts` — Admin guard for /api/v1/admin routes.
- `requireAuth.ts` — Authentication guard for protected routes.
- `securityHeaders.ts` — Security headers (no new dependencies — helmet not needed).

### `backend/server/routes/`

- `admin.ts` — Admin API (mounted at /api/v1/admin — every route requires requireAdmin).
- `answerAudio.ts` — Answer replay API (mount at /api/v1/answer-audio, auth required).
- `auth.ts` — Auth API — POST /api/v1/auth/register | /login | /logout, GET /me.
- `chat.ts` — AI career chat API (mounted at /api/v1/chat, all endpoints require auth).
- `contact.ts` — Public contact API (mounted at /api/v1/contact).
- `cvBuilder.ts` — AI CV Builder API (mounted at /api/v1/cv-builder, all endpoints require auth).
- `cvs.ts` — CV API — POST / | GET / | GET /:id | GET /:id/download | PATCH /:id | DELETE /:id (mounted at /api/v1/cvs, all endpoints require authentication).
- `englishPractice.ts` — English communication practice API (mounted at /api/v1/english-practice, all endpoints require auth).
- `fakeDbHelper.ts` — In-memory fake for backend/drizzle/db.js, shared by the auth route tests.
- `interviews.ts` — Interview API (mounted at /api/v1/interviews, all endpoints require auth).
- `jobProfiles.ts` — Job-profile API — POST / | GET / | GET /:id | PATCH /:id | DELETE /:id (mounted at /api/v1/job-profiles, all endpoints require authentication).
- `liveInterview.ts` — Live interview API (mounted at /api/v1/live-interview, auth required).
- `liveVoice.ts` — Live voice call — WebSocket at /api/v1/live-interview/voice ?sessionId=<live session id>&cvId=<cv id>
- `notifications.ts` — Notifications API (mounted at /api/v1/notifications, all endpoints require auth — Task 05, H-10).
- `password.ts` — Password + profile API — POST /api/v1/auth/forgot-password | /reset-password | /change-password, PATCH /api/v1/auth/profile, DELETE /api/v1/auth/account (Task 0…
- `practiceStreak.ts` — Practice streak API (mount at /api/v1/practice-streak, auth required).
- `profile.ts` — Profile dashboard API (mounted at /api/v1/profile, auth required): real interviews/CVs/jobs/stats aggregation, profile details and default CV.
- `progress.ts` — Progress API (mounted at /api/v1/progress, all endpoints require auth).
- `resumeTailoring.ts` — Resume tailoring API (mounted at /api/v1/resume-tailoring, all endpoints require auth).
- `settings.ts` — User settings API (mounted at /api/v1/settings, all endpoints require auth).
- `skillGap.ts` — Skill gap analysis API (mounted at /api/v1/skill-gap, all endpoints require auth).
- `skillsAgent.ts` — Skills Agent API (mounted at /api/v1/skills-agent, all endpoints require auth).

### `shared/`

- `urduScript.ts` — Devanagari → Urdu script (2026-11-29).
