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
}: {
  children?: ReactNode;
  onBrandClick?: () => void;
  hideAccount?: boolean;
  /** Landing page: anchor links to its sections + one bright Get started. */
  landing?: boolean;
}) {
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const location = useLocation();
  const profileTab = new URLSearchParams(location.search).get("tab");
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
        <BrandLogo to={user ? "/profile" : "/"} onClick={onBrandClick} />
      )}
      {!user && landing && (
        <nav className="mm-nav" aria-label="Landing sections">
          <a href="#how">How it works</a>
          <a href="#feedback">Feedback</a>
          <a href="#included">What's included</a>
          <a href="#roles">Roles</a>
          <a href="#faq">FAQ</a>
        </nav>
      )}
      {!user && !landing && (
        <nav className="mm-nav" aria-label="Main">
          <NavLink to="/features">Features</NavLink>
          <NavLink to="/how-it-works">How it works</NavLink>
          <NavLink to="/about">About</NavLink>
          <NavLink to="/help">Help</NavLink>
        </nav>
      )}
      {user && !hideAccount && (
        <nav className="mm-app-nav" aria-label="App">
          <Link
            to="/profile"
            className={appLinkClass(location.pathname === "/profile" && !profileTab)}
            aria-current={location.pathname === "/profile" && !profileTab ? "page" : undefined}
          >
            Home
          </Link>
          <NavLink to="/live-interview" className={({ isActive }) => appLinkClass(isActive)}>
            Practice
          </NavLink>
          <Link
            to="/profile?tab=interviews"
            className={appLinkClass(location.pathname === "/profile" && profileTab === "interviews")}
            aria-current={
              location.pathname === "/profile" && profileTab === "interviews" ? "page" : undefined
            }
          >
            History
          </Link>
          <Link
            to="/profile?tab=cvs"
            className={appLinkClass(
              (location.pathname === "/profile" && profileTab === "cvs") ||
                location.pathname === "/cv-builder"
            )}
            aria-current={
              (location.pathname === "/profile" && profileTab === "cvs") ||
              location.pathname === "/cv-builder"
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
        {user && !hideAccount && (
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
