/**
 * Practice streak badge + gentle in-app reminder.
 * Shows "3-day practice streak" with a small flame drawing, and when no
 * interview is finished today: "Aaj ki 5-minute practice baaki hai".
 * In-app only (no email/push). On any error it renders nothing.
 */
import { useEffect, useState } from "react";
import {
  fetchPracticeStreak,
  PRACTICE_REMINDER_TEXT,
  shouldShowReminder,
  streakLabel,
  type PracticeStreakData,
} from "../lib/practiceStreak";
import "./PracticeStreak.css";

/** Small flame mark drawn in the current text colour (no emoji). */
function FlameIcon() {
  return (
    <svg className="mm-streak-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M8.6 1.2c.3 2-1 3.2-2.1 4.4C5.4 6.8 4.5 8 4.5 9.8A3.5 3.5 0 0 0 8 13.3a3.5 3.5 0 0 0 3.5-3.5c0-1.3-.5-2.3-1.1-3.1-.1.9-.6 1.6-1.3 1.9.4-2.4-.2-5-2.5-7.4Z"
      />
    </svg>
  );
}

export default function PracticeStreak({ className = "" }: { className?: string }) {
  const [data, setData] = useState<PracticeStreakData | null>(null);

  // Load once when shown. A failed load just keeps it hidden.
  useEffect(() => {
    let alive = true;
    void fetchPracticeStreak().then((d) => {
      if (alive) setData(d);
    });
    return () => {
      alive = false;
    };
  }, []);

  if (!data) return null;
  const label = streakLabel(data.streakDays);
  const remind = shouldShowReminder(data);
  if (!label && !remind) return null;

  return (
    <div className={`mm-streak ${className}`.trim()}>
      {label && (
        <span className="mm-streak-badge">
          <FlameIcon />
          {label}
        </span>
      )}
      {remind && (
        <p className="mm-streak-reminder" role="status">
          {PRACTICE_REMINDER_TEXT}
        </p>
      )}
    </div>
  );
}
