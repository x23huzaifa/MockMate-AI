/**
 * Online / offline detection. useOnline() returns true or false and
 * updates when the browser's "online"/"offline" events fire. The small
 * pure helpers below hold the logic so they can be tested without a browser.
 */
import { useEffect, useState } from "react";

/** Message for the offline banner (Sara needs Gemini, which is online). */
export const OFFLINE_MESSAGE = "You are offline. Sara needs internet to reply — check your Wi-Fi or data.";

/** Read navigator.onLine safely. Unknown (no navigator) counts as online. */
export function readOnline(nav: { onLine?: boolean } | undefined = typeof navigator === "undefined" ? undefined : navigator): boolean {
  return nav?.onLine !== false;
}

/** Next online state for a browser event name ("online" / "offline"). */
export function nextOnlineState(current: boolean, eventType: string): boolean {
  if (eventType === "online") return true;
  if (eventType === "offline") return false;
  return current;
}

/**
 * Listen for online/offline on a target (window in the app). Returns a
 * function that removes the listeners.
 */
export function watchOnline(
  target: Pick<Window, "addEventListener" | "removeEventListener">,
  onChange: (online: boolean) => void
): () => void {
  const handler = (e: Event) => onChange(nextOnlineState(true, e.type));
  target.addEventListener("online", handler);
  target.addEventListener("offline", handler);
  return () => {
    target.removeEventListener("online", handler);
    target.removeEventListener("offline", handler);
  };
}

/** React hook: true while the browser says it is online. */
export function useOnline(): boolean {
  const [online, setOnline] = useState<boolean>(() => readOnline());
  useEffect(() => {
    setOnline(readOnline()); // in case it changed before the effect ran
    return watchOnline(window, setOnline);
  }, []);
  return online;
}
