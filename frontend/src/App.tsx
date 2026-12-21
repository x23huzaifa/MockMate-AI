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
 * /                    → public landing page (signed in → /dashboard)
 * /dashboard           → protected dashboard home (login lands here)
 * /profile             → protected My Profile page (drawer → My Profile)
 * /practice            → protected Practice page (Sara's 4 modes + types)
 * /interview-setup     → protected pre-interview setup (disclaimer + job form)
 * /history             → protected History page (past sessions + filters)
 * /resume              → protected Resume page (upload / build / collection)
 * /login, /register    → auth
 * /verify-email, /reset-password, /forgot-password → auth email flows
 * /features, /how-it-works, /about, /contact, /privacy, /terms → info pages
 * /live-interview      → protected MAIN experience
 * /cv-builder          → protected CV Builder (end-screen icon)
 * /admin               → admin-only panel (kept, unlinked)
 * *                    → NotFound page
 *
 * Hidden (redirect): /chat /cvs /jobs /interview/*
 * /settings/* /progress /skill-gap /skills-agent
 * /resume-tailoring /english-practice → /live-interview;
 * /logo-concepts → /
 */
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { lazy, Suspense, useEffect, type ReactNode } from "react";
import { AuthProvider, useAuth } from "./lib/auth";
import AppShell from "./components/AppShell";
import { HIDDEN_APP_PATHS, HIDDEN_PUBLIC_PATHS } from "./lib/hiddenRoutes";
import ErrorBoundary from "./components/ErrorBoundary";
import Toaster from "./components/Toaster";
import { useTheme } from "./pages/theme";
import ForgotPassword from "./pages/ForgotPassword";
import Landing from "./pages/Landing";
import Login from "./pages/Login";
import NotFound from "./pages/NotFound";
import Register from "./pages/Register";
import ResetPassword from "./pages/ResetPassword";
import VerifyEmail from "./pages/VerifyEmail";

// Guide D-6 (2026-11-27): code splitting. The big pages load on demand,
// so the landing/login page no longer downloads the whole app at once.
const About = lazy(() => import("./pages/About"));
const Contact = lazy(() => import("./pages/Contact"));
const Features = lazy(() => import("./pages/Features"));
const HowItWorks = lazy(() => import("./pages/HowItWorks"));
const Privacy = lazy(() => import("./pages/Privacy"));
const Terms = lazy(() => import("./pages/Terms"));
const CvBuilder = lazy(() => import("./pages/CvBuilder"));
const LiveInterview = lazy(() => import("./pages/LiveInterview"));
const Admin = lazy(() => import("./pages/Admin"));
const Settings = lazy(() => import("./pages/Settings"));
const Profile = lazy(() => import("./pages/Profile"));
const Practice = lazy(() => import("./pages/Practice"));
const InterviewSetup = lazy(() => import("./pages/InterviewSetup"));
const History = lazy(() => import("./pages/History"));
const Resume = lazy(() => import("./pages/Resume"));
const Help = lazy(() => import("./pages/Help"));
const NotAuthorized = lazy(() => import("./pages/Admin").then((m) => ({ default: m.NotAuthorized })));

/**
 * Scroll back to the top on every page change (2026-12-14): React Router
 * keeps the old scroll position, so following a link at the bottom of a
 * long page (e.g. "Log in" on the register page) opened the next page
 * scrolled down. Hash-only changes are left alone so in-page anchors
 * still work.
 */
function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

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
  const location = useLocation();
  if (loading) {
    return <ThemedLoading />;
  }
  if (!user) {
    // 2026-11-29: come back here after signing in (Login uses safeNext).
    const back = `${location.pathname}${location.search}`;
    return <Navigate to={`/login?next=${encodeURIComponent(back)}`} replace />;
  }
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
      <ScrollToTop />
      {/* A crash in any page shows "Kuch ghalat ho gaya" + Reload, not a blank page. */}
      <ErrorBoundary>
      <Suspense fallback={<ThemedLoading />}>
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
        <Route path="/help" element={<Help />} />
        {HIDDEN_PUBLIC_PATHS.map((p) => (
          <Route key={p} path={p} element={<Navigate to="/" replace />} />
        ))}
        {/* Live interview (2026-11-21): the main experience — full-screen,
            outside the sidebar shell. */}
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
        {/* Slim shell (shared header + footer) for the pages besides
            the interview: Profile, CV Builder, Settings, admin. */}
        <Route
          element={
            <ProtectedRoute>
              <AppShell />
            </ProtectedRoute>
          }
        >
          <Route path="/dashboard" element={<Profile view="dashboard" />} />
          <Route path="/profile" element={<Profile view="profile" />} />
          <Route path="/practice" element={<Practice />} />
          <Route path="/interview-setup" element={<InterviewSetup />} />
          <Route path="/history" element={<History />} />
          <Route path="/resume" element={<Resume />} />
          <Route path="/cv-builder" element={<CvBuilder />} />
          <Route path="/settings" element={<Settings />} />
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
      </Suspense>
      </ErrorBoundary>
      <Toaster />
    </AuthProvider>
  );
}
