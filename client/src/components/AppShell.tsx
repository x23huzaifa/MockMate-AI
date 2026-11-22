/**
 * Protected app shell — stripped down (2026-11-21).
 *
 * After login the app is only Upload CV / Start interview → live
 * interview → Jobs / Skill gap / CV Builder. The live interview page is
 * full-screen and does not use this shell; the only pages inside it are
 * the CV Builder (end-screen icon) and the unlinked admin panel. So the
 * shell is: the shared SiteHeader (logo → interview, a "Back to
 * interview" arrow, theme icon, icon-only account menu), the page, and
 * the thin SiteFooter.
 */
import { Link, Outlet } from "react-router-dom";
import { useTheme } from "../pages/theme";
import SiteFooter from "./SiteFooter";
import SiteHeader from "./SiteHeader";

export default function AppShell() {
  const { styles } = useTheme();
  return (
    <div className="mm-page mm-shell">
      <SiteHeader>
        <Link to="/live-interview" className="li-chip li-chip-icon" aria-label="Back to interview" title="Back to interview">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M19 12H5" />
            <path d="m11 18-6-6 6-6" />
          </svg>
        </Link>
      </SiteHeader>
      <main style={{ ...styles.container, width: "100%", flex: 1, paddingTop: "1rem", paddingBottom: "3rem", boxSizing: "border-box" }}>
        <Outlet />
      </main>
      <SiteFooter />
    </div>
  );
}
