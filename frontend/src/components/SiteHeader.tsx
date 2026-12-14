/**
 * The one header used on every page (2026-11-21 redesign).
 *
 * Left: MockMate AI logo. Signed out: a short nav (Features / How it
 * works / About) — hidden on small screens — then Log in / Get started.
 * Signed in: no nav (the app stays minimal), the icon-only account menu.
 * Always: the light/dark icon. Sticky glass bar (brand.css .mm-header).
 * `children` lets the live interview add its call chips (timer etc.).
 */
import type { ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";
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
    <header className="li-top mm-header">
      <BrandLogo to={user ? "/live-interview" : "/"} onClick={onBrandClick} />
      {!user && (
        <nav className="mm-nav" aria-label="Main">
          <NavLink to="/features">Features</NavLink>
          <NavLink to="/how-it-works">How it works</NavLink>
          <NavLink to="/about">About</NavLink>
          <NavLink to="/help">Help</NavLink>
        </nav>
      )}
      <div className="li-top-actions">
        {children}
        {user && !hideAccount && (
          <Link to="/help" className="li-chip li-chip-icon" aria-label="Help and FAQ" title="Help">
            ?
          </Link>
        )}
        <ThemeIconButton theme={theme} onToggle={toggleTheme} />
        {user
          ? !hideAccount && <AccountMenu className="li-chip li-chip-icon" />
          : (
            <>
              <Link to="/login" className="li-chip mm-link-chip">
                Log in
              </Link>
              <Link to="/register" className="mm-pill-sm">
                Get started
              </Link>
            </>
          )}
      </div>
    </header>
  );
}
