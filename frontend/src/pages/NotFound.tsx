/**
 * 404 page (Task 05, L-8).
 *
 * Unknown URLs used to redirect silently to `/` (App.tsx `*` route),
 * which hid mistyped links and dead bookmarks. This page says plainly
 * that the page does not exist and links home (2026-11-21: the extra
 * Dashboard link is gone — signed-in users land on the interview from
 * home anyway).
 */
import { Link } from "react-router-dom";
import PublicNav from "../components/PublicNav";
import { useTheme } from "./theme";

export default function NotFound() {
  const { styles } = useTheme();
  return (
    <div style={styles.pageWrap}>
      <PublicNav />
      <main
        style={{
          ...styles.container,
          maxWidth: 560,
          paddingTop: "10vh",
          paddingBottom: "3rem",
          textAlign: "center",
        }}
      >
        <div style={{ ...styles.card, padding: "2.5rem" }} className="mm-card">
          <h1 style={{ margin: "0 0 0.5rem", fontSize: "1.8rem" }}>
            Page not found
          </h1>
          <p style={{ color: styles.tokens.textSecondary, margin: "0 0 1.5rem" }}>
            That page doesn&apos;t exist (or the link is mistyped). The
            pages below do:
          </p>
          <p style={{ margin: 0 }}>
            <Link to="/" style={styles.navPrimary}>
              Go home
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}
