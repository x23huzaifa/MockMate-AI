/**
 * The one header used on every page (2026-11-21 redesign).
 *
 * Signed out: the public links and auth actions. Signed in: Home,
 * Practice, History and Resume links with a wide account button (first name,
 * Get-started size) that opens the account dropdown. Always: the home logo
 * and light/dark icon. Sticky glass bar (brand.css .mm-header).
 * `children` lets the live interview add its call chips (timer etc.).
 */
import type { ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { useTheme } from "../pages/theme";
import AccountMenu from "./AccountMenu";
import BrandLogo, { BrandMark, Wordmark } from "./BrandLogo";
import ThemeIconButton from "./ThemeIconButton";

export default function SiteHeader({
  children,
  onBrandClick,
  hideAccount = false,
  landing = false,
  minimal = false,
}: {
  children?: ReactNode;
  onBrandClick?: () => void;
  hideAccount?: boolean;
  /** Landing page: anchor links to its sections + one bright Get started. */
  landing?: boolean;
  /**
   * Live interview call bar (2026-12-21): logo, theme button and the
   * profile/account icon only — no nav links, no Help chip, no mode or
   * timer chips. Children (e.g. the "Tap for sound" rescue button)
   * still render.
   */
  minimal?: boolean;
}) {
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const location = useLocation();
  const appLinkClass = (active: boolean) =>
    `mm-app-link${active ? " is-active" : ""}`;
  return (
    <header className="li-top mm-header">
      {hideAccount ? (
        <span className="mm-brand" aria-label="MockMate AI">
          <BrandMark />
          <Wordmark />
        </span>
      ) : (
        <BrandLogo to={user ? "/dashboard" : "/"} onClick={onBrandClick} />
      )}
      {!minimal && !user && landing && (
        <nav className="mm-nav" aria-label="Landing sections">
          <a href="#how">How it works</a>
          <a href="#feedback">Feedback</a>
          <a href="#included">What's included</a>
          <a href="#roles">Roles</a>
          <a href="#faq">FAQ</a>
        </nav>
      )}
      {!minimal && !user && !landing && (
        <nav className="mm-nav" aria-label="Main">
          <NavLink to="/features">Features</NavLink>
          <NavLink to="/how-it-works">How it works</NavLink>
          <NavLink to="/about">About</NavLink>
          <NavLink to="/help">Help</NavLink>
        </nav>
      )}
      {user && !hideAccount && !minimal && (
        <nav className="mm-app-nav" aria-label="App">
          <Link
            to="/dashboard"
            className={appLinkClass(location.pathname === "/dashboard")}
            aria-current={location.pathname === "/dashboard" ? "page" : undefined}
          >
            Home
          </Link>
          <NavLink
            to="/practice"
            className={({ isActive }) =>
              appLinkClass(isActive || location.pathname === "/live-interview")
            }
          >
            Practice
          </NavLink>
          <NavLink to="/history" className={({ isActive }) => appLinkClass(isActive)}>
            History
          </NavLink>
          <Link
            to="/resume"
            className={appLinkClass(
              location.pathname === "/resume" || location.pathname === "/cv-builder"
            )}
            aria-current={
              location.pathname === "/resume" || location.pathname === "/cv-builder"
                ? "page"
                : undefined
            }
          >
            Resume
          </Link>
        </nav>
      )}
      <div className="li-top-actions">
        {children}
        {user && !hideAccount && !minimal && (
          <Link to="/help" className="li-chip li-chip-icon" aria-label="Help and FAQ" title="Help">
            ?
          </Link>
        )}
        <ThemeIconButton theme={theme} onToggle={toggleTheme} />
        {user
          ? !hideAccount && <AccountMenu className="mm-pill-sm mm-account-btn" />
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
