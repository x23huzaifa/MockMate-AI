/**
 * ConfirmModal — in-app confirmation dialog (Task 05, M-B27).
 *
 * Replaces every `window.confirm` in the client. The native confirm
 * blocks the page, cannot be styled, and is invisible to the theme;
 * this modal is theme-aware (tokens from `useTheme()`), traps focus on
 * the confirm button when it opens, closes on Escape, and closes when
 * the backdrop is clicked. Cancel never runs the action — the caller
 * only runs it from `onConfirm`.
 *
 * Props:
 * - `open` — render nothing when false.
 * - `title` / `message` — the question, e.g. "Delete this CV?".
 * - `confirmLabel` / `cancelLabel` — button text ("Delete" / "Cancel").
 * - `onConfirm` / `onCancel` — the caller's actions.
 */
import { useEffect, useRef } from "react";
import type { CSSProperties } from "react";
import { useTheme } from "../pages/theme";
import { FONT } from "../pages/theme";

export interface ConfirmModalProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export default function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  const { tokens } = useTheme();
  const confirmRef = useRef<HTMLButtonElement | null>(null);

  // Focus lands on the confirm button when the modal opens, and
  // Escape closes it (same as Cancel — the action never runs).
  useEffect(() => {
    if (!open) return;
    confirmRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  const overlay: CSSProperties = {
    position: "fixed",
    inset: 0,
    background: "rgba(0, 0, 0, 0.5)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: "1rem",
    zIndex: 100,
  };
  const dialog: CSSProperties = {
    background: tokens.card,
    color: tokens.text,
    border: `1px solid ${tokens.border}`,
    borderRadius: tokens.radius,
    padding: "1.25rem",
    width: "min(26rem, 100%)",
    fontFamily: FONT,
    boxShadow: "0 1rem 2.5rem rgba(0, 0, 0, 0.35)",
  };
  const cancelButton: CSSProperties = {
    background: "transparent",
    color: tokens.text,
    border: `1px solid ${tokens.borderStrong}`,
    borderRadius: 8,
    padding: "0.55rem 1rem",
    fontFamily: FONT,
    fontSize: "0.9rem",
    fontWeight: 600,
    cursor: "pointer",
  };
  const confirmButton: CSSProperties = {
    background: tokens.danger,
    color: "#FFFFFF",
    border: "none",
    borderRadius: 8,
    padding: "0.55rem 1rem",
    fontFamily: FONT,
    fontSize: "0.9rem",
    fontWeight: 600,
    cursor: "pointer",
  };

  return (
    <div
      style={overlay}
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-modal-title"
        aria-describedby="confirm-modal-message"
        style={dialog}
      >
        <h2
          id="confirm-modal-title"
          style={{ margin: "0 0 0.5rem", fontSize: "1.1rem" }}
        >
          {title}
        </h2>
        <p
          id="confirm-modal-message"
          style={{
            margin: "0 0 1.25rem",
            fontSize: "0.92rem",
            color: tokens.textSecondary,
          }}
        >
          {message}
        </p>
        <div
          style={{ display: "flex", justifyContent: "flex-end", gap: "0.6rem" }}
        >
          <button type="button" style={cancelButton} onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            type="button"
            ref={confirmRef}
            style={confirmButton}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
