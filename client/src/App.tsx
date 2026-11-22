/**
 * App shell: auth provider + route table.
 *
 * 2026-11-21 strip-down (user: "jo bhi extra sab kuch hai wo sab remove
 * karo"): after login the app is ONLY Upload CV / Start interview → the
 * live interview → Jobs / Skill gap / CV Builder. Every other protected
 * page was removed from the UI (clean release 2026-11-22): its old URL
 * redirects to /live-interview so bookmarks still work. The backend APIs
 * are kept.
 * Public pages: landing, auth, and Features / How it works / About /
 * Contact / Privacy / Terms (rewritten for the new flow, linked from the
 * thin footer). The dev-only /logo-concepts page redirects home.
 *
 * Visible routes:
 * /                    → public landing page (signed in → /live-interview)
 * /login, /register    → auth
 * /verify-email, /reset-password, /forgot-password → auth email flows
 * /features, /how-it-works, /about, /contact, /privacy, /terms → info pages
 * /live-interview      → protected MAIN experience
 * /cv-builder          → protected CV Builder (end-screen icon)
 * /admin               → admin-only panel (kept, unlinked)
 * *                    → NotFound page
 *
 * Hidden (redirect): /dashboard /chat /profile /cvs /jobs /interview/*
 * /settings/* /progress /history /skill-gap /skills-agent
 * /resume-tailoring /english-practice → /live-interview;
 * /logo-concepts → /
 */
import { Navigate, Route, Routes } from "react-router-dom";
import type { ReactNode } from "react";
import { AuthProvider, useAuth } from "./lib/auth";
import AppShell from "./components/AppShell";
import About from "./pages/About";
import Contact from "./pages/Contact";
import Features from "./pages/Features";
import HowItWorks from "./pages/HowItWorks";
import { HIDDEN_APP_PATHS, HIDDEN_PUBLIC_PATHS } from "./lib/hiddenRoutes";
import { useTheme } from "./pages/theme";
import Admin, { NotAuthorized } from "./pages/Admin";
import CvBuilder from "./pages/CvBuilder";
import ForgotPassword from "./pages/ForgotPassword";
import Landing from "./pages/Landing";
import LiveInterview from "./pages/LiveInterview";
import Login from "./pages/Login";
import NotFound from "./pages/NotFound";
import Privacy from "./pages/Privacy";
import Register from "./pages/Register";
import ResetPassword from "./pages/ResetPassword";
import Terms from "./pages/Terms";
import VerifyEmail from "./pages/VerifyEmail";

/**
 * Task 05 (L-9): the themed loading state for the route guards. The
 * old bare `Loading…` div sat on the dark `index.html` body as
 * grey-on-navy with no background. This is the same pageWrap the
 * themed pages use, so the wait looks like the app.
 */
function ThemedLoading() {
  const { styles } = useTheme();
  return (
    <div
      style={{
        ...styles.pageWrap,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <p style={{ color: styles.tokens.textSecondary }}>Loading…</p>
    </div>
  );
}

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return <ThemedLoading />;
  }
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

/**
 * Admin-only route. Signed-out visitors go to /login; signed-in non-admins
 * get a "Not authorized" page — never a redirect loop (a redirect to
 * /dashboard would just bounce them back here).
 */
function AdminRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return <ThemedLoading />;
  }
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== "admin") return <NotAuthorized />;
  return <>{children}</>;
}

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/verify-email" element={<VerifyEmail />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/terms" element={<Terms />} />
        <Route path="/features" element={<Features />} />
        <Route path="/how-it-works" element={<HowItWorks />} />
        <Route path="/about" element={<About />} />
        <Route path="/contact" element={<Contact />} />
        {HIDDEN_PUBLIC_PATHS.map((p) => (
          <Route key={p} path={p} element={<Navigate to="/" replace />} />
        ))}
        {/* Live interview (2026-11-21): the main experience — full-screen,
            outside the sidebar shell. /dashboard now lands here too. */}
        <Route
          path="/live-interview"
          element={
            <ProtectedRoute>
              <LiveInterview />
            </ProtectedRoute>
          }
        />
        {HIDDEN_APP_PATHS.map((p) => (
          <Route key={p} path={p} element={<Navigate to="/live-interview" replace />} />
        ))}
        {/* Slim shell (back arrow + theme icon + account menu) for the
            only pages left besides the interview: CV Builder and the
            unlinked admin panel. */}
        <Route
          element={
            <ProtectedRoute>
              <AppShell />
            </ProtectedRoute>
          }
        >
          <Route path="/cv-builder" element={<CvBuilder />} />
          <Route
            path="/admin"
            element={
              <AdminRoute>
                <Admin />
              </AdminRoute>
            }
          />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Routes>
    </AuthProvider>
  );
}
