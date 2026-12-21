/**
 * Success/save notification that disappears on its own after a few
 * seconds (user request 2026-12-21: 3–5 seconds, not stuck on the
 * page). Used wherever details are saved — profile, job search
 * goals, saved jobs, resumes — so every save message behaves the
 * same. Error alerts stay until fixed; only success notices use this.
 */
import { useEffect } from "react";

/** How long a save notification stays on screen (3–5 seconds). */
export const SAVE_NOTICE_MS = 4000;

export default function SaveNotice({
  message,
  onDismiss,
}: {
  message: string;
  onDismiss: () => void;
}) {
  useEffect(() => {
    const timer = setTimeout(onDismiss, SAVE_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [message, onDismiss]);

  return (
    <div role="status" className="mm-alert mm-alert-ok">
      {message}
    </div>
  );
}
