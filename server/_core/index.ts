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
import { attachLiveVoice } from "../routes/liveVoice.js";

const app = express();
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

// Task 05 (M-B5): Origin/Referer check for state-changing /api/v1
// requests — mounted before the routers, after the JSON + cookie
// parsers. GET/HEAD/OPTIONS pass through untouched (see originCheck.ts).
app.use("/api/v1", originCheck);

app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/auth", passwordRoutes);
app.use("/api/v1/chat", chatRoutes);
app.use("/api/v1/cvs", cvsRoutes);
app.use("/api/v1/job-profiles", jobProfilesRoutes);
app.use("/api/v1/interviews", interviewsRoutes);
app.use("/api/v1/settings", settingsRoutes);
app.use("/api/v1/admin", adminRoutes);
app.use("/api/v1/progress", progressRoutes);
app.use("/api/v1/notifications", notificationsRoutes);
app.use("/api/v1/contact", contactRoutes);
app.use("/api/v1/cv-builder", cvBuilderRoutes);
app.use("/api/v1/skill-gap", skillGapRoutes);
app.use("/api/v1/skills-agent", skillsAgentRoutes);
app.use("/api/v1/resume-tailoring", resumeTailoringRoutes);
app.use("/api/v1/english-practice", englishPracticeRoutes);
app.use("/api/v1/live-interview", liveInterviewRoutes);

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
    app.use(express.static(distDir));
    // SPA fallback (Express 4/5 compatible: plain middleware, no "*" route).
    app.use((_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
    return;
  }

  const { createServer: createViteServer } = await import("vite");
  const vite = await createViteServer({
    server: { middlewareMode: true },
    appType: "custom",
  });
  app.use(vite.middlewares);

  const indexHtml = fs.readFileSync(
    path.resolve(process.cwd(), "index.html"),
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
}

start().catch((err) => {
  console.error("[mockmate-ai] Failed to start:", err);
  process.exit(1);
});
