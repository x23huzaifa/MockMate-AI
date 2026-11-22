/**
 * The one header used on every page (2026-11-21 redesign).
 *
 * Left: MockMate AI logo. Right: light/dark icon, then either the
 * icon-only account menu (signed in → Log out) or Log in / Sign up
 * (signed out). No other nav links — the user asked for a minimal app.
 * `children` lets the live interview add its call chips (timer etc.).
 */
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { useTheme } from "../pages/theme";
import AccountMenu from "./AccountMenu";
import BrandLogo from "./BrandLogo";
import ThemeIconButton from "./ThemeIconButton";

export default function SiteHeader({
  children,
  onBrandClick,
  hideAccount = false,
}: {
  children?: ReactNode;
  onBrandClick?: () => void;
  hideAccount?: boolean;
}) {
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();
  return (
    <header className="li-top">
      <BrandLogo to={user ? "/live-interview" : "/"} onClick={onBrandClick} />
      <div className="li-top-actions">
        {children}
        <ThemeIconButton theme={theme} onToggle={toggleTheme} />
        {user
          ? !hideAccount && <AccountMenu className="li-chip li-chip-icon" />
          : (
            <>
              <Link to="/login" className="li-chip mm-link-chip">
                Log in
              </Link>
              <Link to="/register" className="mm-pill-sm">
                Sign up
              </Link>
            </>
          )}
      </div>
    </header>
  );
}
