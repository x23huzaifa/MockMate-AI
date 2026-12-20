/**
 * Account menu (2026-11-21 strip-down; name + small email added
 * inside the menu 2026-12-15).
 *
 * The user asked for every extra removed after login. A wide pill
 * button (same size as "Get started") with a person icon and the
 * user's first name opens a dropdown drawer below it: Profile
 * (/profile dashboard), Saved Jobs, Settings (/profile?tab=settings — profile
 * details, password, delete account) and Log out. After logging out
 * the user lands on the landing page (/), never the login page.
 * Closes on outside click and Escape.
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

  const firstName = (user.firstName?.trim() || user.name.trim().split(/\s+/)[0] || "").trim();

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
        style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6, cursor: "pointer", ...buttonStyle }}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
        </svg>
        <span className="mm-account-name">{firstName || user.name || "Account"}</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div
          role="menu"
          style={{
            position: "absolute",
            right: 0,
            top: "calc(100% + 8px)",
            minWidth: 200, maxWidth: 260,
            padding: 6,
            borderRadius: 12,
            background: "var(--li-surface, #ffffff)",
            color: "var(--li-ink, #0d0d0e)",
            border: "1px solid var(--li-line, rgba(13,13,14,0.12))",
            boxShadow: "0 10px 30px rgba(0,0,0,0.18)",
            zIndex: 50,
          }}
        >
          <div style={{ padding: "8px 12px 10px", borderBottom: "1px solid var(--li-line, rgba(13,13,14,0.12))", marginBottom: 6 }}>
            <div style={{ fontWeight: 650, fontSize: 14.5, lineHeight: 1.3, overflowWrap: "anywhere" }}>{user.name}</div>
            <div style={{ fontSize: 12, lineHeight: 1.35, color: "var(--li-muted, #6b7280)", overflowWrap: "anywhere" }}>{user.email}</div>
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              navigate("/profile");
            }}
            style={itemStyle}
          >
            Profile
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              navigate("/profile?tab=jobs");
            }}
            style={itemStyle}
          >
            Saved Jobs
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              navigate("/profile?tab=settings");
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
              // logout() itself lands on "/" (see lib/auth.tsx).
              await logout();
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
