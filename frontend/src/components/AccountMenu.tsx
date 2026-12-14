/**
 * Icon-only account menu (2026-11-21 strip-down).
 *
 * The user asked for every extra removed after login. A round person
 * icon opens a small menu: Settings (/settings — change password,
 * delete account) and Log out. After logging out the user lands on
 * /login with "You've signed out". Closes on outside click and Escape.
 */
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";

export default function AccountMenu({
  className,
  buttonStyle,
}: {
  className?: string;
  buttonStyle?: CSSProperties;
}) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!user) return null;

  // Same look for every menu row.
  const itemStyle: CSSProperties = {
    width: "100%",
    textAlign: "left",
    padding: "8px 12px",
    border: 0,
    borderRadius: 8,
    background: "transparent",
    color: "inherit",
    font: "inherit",
    cursor: "pointer",
  };

  return (
    <div ref={boxRef} style={{ position: "relative", display: "inline-flex" }}>
      <button
        type="button"
        className={className}
        aria-label="Account"
        aria-haspopup="menu"
        aria-expanded={open}
        title={user.email}
        onClick={() => setOpen((o) => !o)}
        style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: "pointer", ...buttonStyle }}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
        </svg>
      </button>
      {open && (
        <div
          role="menu"
          style={{
            position: "absolute",
            right: 0,
            top: "calc(100% + 8px)",
            minWidth: 140,
            padding: 6,
            borderRadius: 12,
            background: "var(--li-surface, #ffffff)",
            color: "var(--li-ink, #0d0d0e)",
            border: "1px solid var(--li-line, rgba(13,13,14,0.12))",
            boxShadow: "0 10px 30px rgba(0,0,0,0.18)",
            zIndex: 50,
          }}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              navigate("/settings");
            }}
            style={itemStyle}
          >
            Settings
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={async () => {
              setOpen(false);
              await logout();
              // Clean login page with a short "You've signed out" note.
              navigate("/login?signedout=1", { replace: true });
            }}
            style={itemStyle}
          >
            Log out
          </button>
        </div>
      )}
    </div>
  );
}
