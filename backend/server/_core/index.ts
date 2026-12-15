/**
 * MockMate AI — server entry point.
 *
 * Single-port setup: Express serves both the versioned REST API (/api/v1/...)
 * and the client. In development, Vite runs as Express middleware (with HMR).
 * In production (NODE_ENV=production), the prebuilt client in dist/ is served
 * statically. Unknown /api routes return JSON 404s; everything else falls back
 * to index.html for client-side routing. The live voice call uses a
 * WebSocket on the same port (server/routes/liveVoice.ts).
 */
import cookieParser from "cookie-parser";
import express from "express";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { ENV } from "./env.js";
import { aiStartupLine, aiStatus } from "../ai/index.js";
import { securityHeaders } from "../middleware/securityHeaders.js";
import { originCheck } from "../middleware/originCheck.js";
import { errorHandler } from "../middleware/errorHandler.js";
import {
  STALE_EVALUATING_AFTER_MS,
  sweepStaleEvaluatingSessions,
} from "../lib/staleEvaluatingSweeper.js";
import authRoutes from "../routes/auth.js";
import passwordRoutes from "../routes/password.js";
import chatRoutes from "../routes/chat.js";
import cvBuilderRoutes from "../routes/cvBuilder.js";
import cvsRoutes from "../routes/cvs.js";
import englishPracticeRoutes from "../routes/englishPractice.js";
import interviewsRoutes from "../routes/interviews.js";
import jobProfilesRoutes from "../routes/jobProfiles.js";
import settingsRoutes from "../routes/settings.js";
import skillGapRoutes from "../routes/skillGap.js";
import skillsAgentRoutes from "../routes/skillsAgent.js";
import resumeTailoringRoutes from "../routes/resumeTailoring.js";
import adminRoutes from "../routes/admin.js";
import progressRoutes from "../routes/progress.js";
import notificationsRoutes from "../routes/notifications.js";
import contactRoutes from "../routes/contact.js";
import liveInterviewRoutes from "../routes/liveInterview.js";
import practiceStreakRoutes from "../routes/practiceStreak.js";
import profileRoutes from "../routes/profile.js";
import answerAudioRoutes from "../routes/answerAudio.js";
import { attachLiveVoice } from "../routes/liveVoice.js";
import { sql } from "drizzle-orm";
import { db } from "../../drizzle/db.js";

const app = express();
// 2026-11-23 deploy audit: do not advertise the framework in every response.
app.disable("x-powered-by");
// Task 08 (M-B6): explicit proxy trust — default false (no proxy, local
// dev). Set TRUST_PROXY only when a trusted reverse proxy / tunnel sits
// in front; see server/lib/trustProxy.ts. Rate limiters key off req.ip,
// so this must be right before any limiter can be trusted.
app.set("trust proxy", ENV.TRUST_PROXY);
app.use(securityHeaders);
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

// ---------------------------------------------------------------------------
// API routes (v1)
// ---------------------------------------------------------------------------

app.get("/api/v1/health", (_req, res) => {
  // App health (always local) is separate from AI health: `ok` tells you
  // the server is up; `ai.configured` tells you whether a real LLM (Gemini)
  // is serving requests or the built-in template engine is. The key is
  // never included.
  res.json({ ok: true, service: "mockmate-ai", ai: aiStatus() });
});

// 2026-11-23 deploy audit: readiness probe for hosting platforms. Unlike
// /health (process up), this also pings MySQL (1.5 s budget) and answers
// 503 when the database is unreachable, so a host can hold traffic until
// the app can really serve logins. No details or secrets are returned.
app.get("/api/v1/health/ready", async (_req, res) => {
  try {
    await Promise.race([
      db.execute(sql`select 1`),
      new Promise((_r, reject) => setTimeout(() => reject(new Error("timeout")), 1500)),
    ]);
    res.json({ ok: true, db: "up" });
  } catch {
    res.status(503).json({ ok: false, db: "down" });
  }
});

// Task 05 (M-B5): Origin/Referer check for state-changing /api/v1
// requests — mounted before the routers, after the JSON + cookie
// parsers. GET/HEAD/OPTIONS pass through untouched (see originCheck.ts).
app.use("/api/v1", originCheck);

app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/auth", passwordRoutes);
app.use("/api/v1/cvs", cvsRoutes);
app.use("/api/v1/admin", adminRoutes);
app.use("/api/v1/contact", contactRoutes);
app.use("/api/v1/cv-builder", cvBuilderRoutes);
app.use("/api/v1/live-interview", liveInterviewRoutes);
// Daily practice streak + recorded voice answers (2026-11-29).
app.use("/api/v1/practice-streak", practiceStreakRoutes);
app.use("/api/v1/answer-audio", answerAudioRoutes);
// Profile dashboard (2026-12-15): /profile page data + saved practice jobs.
app.use("/api/v1/profile", profileRoutes);
app.use("/api/v1/job-profiles", jobProfilesRoutes);
app.use("/api/v1/notifications", notificationsRoutes);

// Guide D-3 (2026-11-27): the old pages were removed from the UI on
// 2026-11-21, and a grep of client/src proves nothing calls these APIs any
// more, so they are no longer mounted (smaller attack surface, simpler
// viva story). The code and its tests stay in the repo; set LEGACY_API=on
// in .env to mount them again.
if ((process.env.LEGACY_API ?? "").trim().toLowerCase() === "on") {
  app.use("/api/v1/chat", chatRoutes);
  app.use("/api/v1/interviews", interviewsRoutes);
  app.use("/api/v1/settings", settingsRoutes);
  app.use("/api/v1/progress", progressRoutes);
  app.use("/api/v1/skill-gap", skillGapRoutes);
  app.use("/api/v1/skills-agent", skillsAgentRoutes);
  app.use("/api/v1/resume-tailoring", resumeTailoringRoutes);
  app.use("/api/v1/english-practice", englishPracticeRoutes);
}

// Unknown /api routes → JSON 404. Registered after all real API routes and
// before the SPA fallback so API consumers never receive HTML.
app.use("/api", (_req, res) => {
  res.status(404).json({ ok: false, error: "Not found" });
});

// ---------------------------------------------------------------------------
// Client serving
// ---------------------------------------------------------------------------

async function mountClient(): Promise<void> {
  if (ENV.NODE_ENV === "production") {
    const distDir = path.resolve(process.cwd(), "dist");
    // 2026-11-23 deploy audit: Vite's /assets files have a content hash in
    // their name, so browsers/CDNs may keep them for a year; index.html and
    // the un-hashed public files (favicon, worklet) are always revalidated
    // so a new deploy shows up at once.
    app.use(
      "/assets",
      express.static(path.join(distDir, "assets"), {
        immutable: true,
        maxAge: "365d",
      })
    );
    // A missing hashed file (old tab after a redeploy) is a plain 404 —
    // never index.html served as JavaScript.
    app.use("/assets", (_req, res) => {
      res.status(404).end();
    });
    app.use(express.static(distDir, { index: false, maxAge: 0 }));
    // SPA fallback (Express 4/5 compatible: plain middleware, no "*" route).
    app.use((_req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(path.join(distDir, "index.html"));
    });
    return;
  }

  const { createServer: createViteServer } = await import("vite");
  // Folder restructure (Dec 2026): the React app lives in frontend/, so Vite
  // is pointed at frontend/vite.config.ts (whose root is frontend/).
  const vite = await createViteServer({
    configFile: path.resolve(process.cwd(), "frontend", "vite.config.ts"),
    server: { middlewareMode: true },
    appType: "custom",
  });
  app.use(vite.middlewares);

  const indexHtml = fs.readFileSync(
    path.resolve(process.cwd(), "frontend", "index.html"),
    "utf-8"
  );
  // SPA fallback for page routes in dev; Vite transforms index.html with HMR.
  app.use(async (req, res, next) => {
    try {
      const html = await vite.transformIndexHtml(req.originalUrl, indexHtml);
      res.status(200).set({ "Content-Type": "text/html" }).end(html);
    } catch (err) {
      vite.ssrFixStacktrace(err as Error);
      next(err);
    }
  });
}

async function start(): Promise<void> {
  // Importing ENV already validated required variables; a missing secret
  // throws here with a clear message instead of failing cryptically later.
  await mountClient();

  // Task 05 (H-8): a session stuck in `evaluating` (crash mid-answer)
  // is reset to `awaiting_answer` so the candidate can retry instead of
  // owning a dead session — once at startup, then every 10 minutes.
  // Failures are logged, never fatal: the sweep is housekeeping, and a
  // DB hiccup here must not take the server down.
  const runSweep = () => {
    sweepStaleEvaluatingSessions()
      .then((reset) => {
        if (reset > 0) {
          console.log(
            `[mockmate-ai] Reset ${reset} stale evaluating interview session(s) to awaiting_answer.`
          );
        }
      })
      .catch((err) => {
        console.error(
          "[mockmate-ai] Stale-evaluating sweep failed:",
          err
        );
      });
  };
  runSweep();
  const sweepTimer = setInterval(runSweep, STALE_EVALUATING_AFTER_MS);
  // Do not keep the process alive for the timer alone (tests / shutdown).
  sweepTimer.unref();

  // Task 05 (M-B14): central error handler — LAST middleware, after the
  // SPA fallback, so multer/Vite errors escaping the routers are
  // answered with generic JSON instead of Express's stack-trace default.
  app.use(errorHandler);

  // A plain Node HTTP server (instead of app.listen) so the live voice
  // call's WebSocket can share port 3100 with the REST API.
  const server = http.createServer(app);
  attachLiveVoice(server);
  server.listen(ENV.PORT, () => {
    console.log(
      `[mockmate-ai] Server running on http://localhost:${ENV.PORT}/ (${ENV.NODE_ENV})`
    );
    // Never crashes when the key is missing — template/demo mode is the
    // safe default (see server/ai/config.ts).
    console.log(`[mockmate-ai] ${aiStartupLine()}`);
  });

  // 2026-11-23 deploy audit: hosts (Render, Railway, Fly, Docker, pm2)
  // stop the app with SIGTERM. Stop accepting new connections, drop idle
  // keep-alive sockets, let in-flight requests finish, then exit;
  // force-exit after 10 s if a live call keeps a socket open. (Ctrl+C /
  // SIGINT in a terminal keeps Node's normal instant exit.)
  process.once("SIGTERM", () => {
    console.log("[mockmate-ai] SIGTERM received — shutting down.");
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 10_000).unref();
  });
}

start().catch((err) => {
  console.error("[mockmate-ai] Failed to start:", err);
  process.exit(1);
});
