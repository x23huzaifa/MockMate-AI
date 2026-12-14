/**
 * Shows the toast messages from lib/toast.ts at the bottom centre of the
 * screen. Render <Toaster /> ONCE in App.tsx; then call showToast() anywhere.
 * Screen readers hear each message (role="status", aria-live="polite").
 */
import { useEffect, useState } from "react";
import { dismissToast, getToasts, subscribe, type Toast } from "../lib/toast";
import "./Toaster.css";

/** Pure list view (also used by the test). */
export function ToastList({ toasts, onClose }: { toasts: Toast[]; onClose?: (id: number) => void }) {
  return (
    <div className="mm-toaster" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`mm-toast mm-toast-${t.kind}`}>
          <span className="mm-toast-text">{t.message}</span>
          <button type="button" className="mm-toast-close" aria-label="Close message" onClick={() => onClose?.(t.id)}>
            ×
          </button>
        </div>
      ))}
    </div>
  );
}

export default function Toaster() {
  const [toasts, setToasts] = useState<Toast[]>(getToasts());
  // Follow the store: re-render whenever a toast is added or removed.
  useEffect(() => subscribe(setToasts), []);
  return <ToastList toasts={toasts} onClose={dismissToast} />;
}
