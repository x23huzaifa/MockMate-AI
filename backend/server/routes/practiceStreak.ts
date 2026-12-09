/**
 * Practice streak API (mount at /api/v1/practice-streak, auth required).
 *
 * GET / → { streakDays, practicedToday, lastPracticeDate }
 * Counted from the user's own saved interview results (Pakistan time).
 */
import { Router } from "express";
import { requireAuth } from "../middleware/requireAuth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { practiceStreak } from "../lib/practiceStreak.js";
import { listFinishedDates } from "../lib/practiceStreakStore.js";

const router = Router();

router.use(requireAuth);

/** Read this user's finish dates and turn them into a streak. */
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const dates = await listFinishedDates(userId);
    res.set("Cache-Control", "private, no-store");
    res.json(practiceStreak(dates, new Date()));
  })
);

export default router;
