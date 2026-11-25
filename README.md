# MockMate AI

A live AI mock interview from your own CV. You upload your CV and a Gemini
interviewer talks to you in real time, asking questions about your CV the way a
human interviewer would. You answer by voice: your words show up as you speak,
and the interviewer's reply is spoken back. There is no Submit button and no
hints during the interview. When it ends you get **job suggestions**, a
**skill gap** list and the **CV Builder**.

## How it works (short version for a viva)

| Part | What it uses |
|---|---|
| Frontend | React 19 + Vite + TypeScript (`client/`) |
| Backend | Express 5 REST API under `/api/v1` (`server/`) |
| Database | MySQL with Drizzle ORM and SQL migrations (`drizzle/`) |
| AI | Google Gemini free tier, server-side key only (`server/ai/`) |
| Voice | Gemini Live API: real-time voice in and out over a WebSocket (`server/routes/liveVoice.ts`); falls back to the browser's speech features |
| Auth | bcryptjs password hashes + JWT in an httpOnly cookie |

The flow is **upload CV → read the CV text and skills (`server/lib/cvParser.ts`)
→ live voice call with the interviewer "Sara" (`server/routes/liveVoice.ts`,
`server/ai/geminiLive.ts`; both sides' words are saved as interview turns)
→ end-of-interview jobs and skill gap**. If the live call cannot connect, the
interview continues in a simple voice mode: browser speech + a streamed text
reply (`server/routes/liveInterview.ts`, `server/ai/liveInterviewProvider.ts`).

If Google says the Gemini model is busy (error 503 "high demand"), the server
automatically tries the next free model (`server/ai/modelFallback.ts`). Without a
Gemini key the app still runs and uses its built-in template interviewer, and
it says so on screen.

## Setup on Windows (cmd)

Needs: Git, Node.js, pnpm, and XAMPP with MySQL running. Create an empty MySQL
database called `interview_saathi` first (phpMyAdmin → New).

```
cd /d D:\
git clone https://github.com/x23huzaifa/mockmate-ai.git mockmate
cd /d D:\mockmate
pnpm install
copy .env.example .env
code .env
pnpm db:migrate
pnpm dev
```

In `.env` (opened by `code .env`), remove the `#` from these lines and fill them in:
`DATABASE_URL`, `JWT_SECRET`, `AI_PROVIDER=gemini`, `GEMINI_API_KEY`.
Never share `.env` or a screenshot of it.

Then open http://localhost:3100, register, upload your CV and start talking.

Instead of the last command you can double-click **`mockmate.bat`**
(START / STOP / RESTART / OPEN WEBSITE / CHECK STATUS).

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` | Run the app on http://localhost:3100 |
| `pnpm test` | Run all automated tests |
| `pnpm check` | TypeScript type check |
| `pnpm build` | Production build |
| `pnpm db:migrate` | Create / update the database tables |
| `pnpm seed:admin` | Create an admin account |

## Notes

- Use Chrome or Edge: the voice part needs the browser's speech features and
  microphone permission.
- If Gemini fails, the dev terminal prints a line starting with
  `[live-api]` (live voice call), `[live-interview] reply failed:` or
  `[ai] Gemini request failed` that says why (the key is never printed).
- `.env`, `node_modules/` and build output are never committed.
