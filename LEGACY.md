# Legacy API routes (off by default)

MockMate's live interview (CV upload → Sara → results) uses only the
`/api/v1/live-interview`, `/api/v1/cv`, `/api/v1/auth` and CV Builder
routes.

The 10 older API groups from before the November 2026 redesign are
**still in the code but switched off**:

`/api/v1/chat`, `/api/v1/job-profiles`, `/api/v1/interviews`,
`/api/v1/settings`, `/api/v1/progress`, `/api/v1/notifications`,
`/api/v1/skill-gap`, `/api/v1/skills-agent`, `/api/v1/resume-tailoring`,
`/api/v1/english-practice`.

They are wired up in `server/_core/index.ts` only when `LEGACY_API=on` — otherwise they are not mounted, so nobody can call them (the
page no longer uses them). They were not deleted on purpose — they are kept
for reference and can be switched back on.

To turn them back on, add this line to `.env` and restart the server:

```
LEGACY_API=on
```

Remove the line (or set anything else) to switch them off again.
