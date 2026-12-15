/**
 * Auth state for the SPA.
 *
 * - On load, GET /api/v1/auth/me (cookie is httpOnly; the browser sends it
 *   automatically with credentials: "include").
 * - login POSTs credentials; the server sets the session cookie.
 * - register POSTs credentials; the server answers 201 { message } with
 *   NO user and NO session (Task 05, H-5) — the account is unverified
 *   until the emailed link is clicked, or auto-verified at registration
 *   when SMTP is unconfigured (E-10, option a) — so register() returns
 *   the message ("Check your email to verify your account." /
 *   "Your account is ready — you can sign in now.") and never signs in.
 * - Server errors arrive as { error: "<message>", code?: "<CODE>" } and
 *   are surfaced as-is; the code rides on the thrown Error so pages can
 *   branch on it (e.g. EMAIL_NOT_VERIFIED → offer a resend).
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { api, onUnauthorized } from "./api";

/**
 * Re-exported so existing imports keep working (Login.tsx reads the
 * server error code via apiErrorCode). The implementation lives in
 * ./api.ts — the single fetch helper (Task 05, M-B18).
 */
export { apiErrorCode } from "./api";

export interface AuthUser {
  id: number;
  name: string;
  firstName?: string;
  lastName?: string;
  email: string;
  role: string;
  createdAt?: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  /**
   * Task 05 (H-5): registration does NOT sign the user in — the server
   * returns 201 { message } with no user and no session. The message is
   * returned so the Register page can show it ("Check your email to
   * verify your account.") instead of navigating to /dashboard.
   */
  register: (
    firstName: string,
    lastName: string,
    email: string,
    password: string
  ) => Promise<string>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  // Task 05 (M-B18): a 401 on ANY api() call means the session died
  // mid-use — clear the user so ProtectedRoute bounces to /login
  // instead of leaving the page on a stale session.
  useEffect(() => onUnauthorized(() => setUser(null)), []);

  const refresh = useCallback(async () => {
    try {
      const data = await api<{ user: AuthUser }>("/api/v1/auth/me");
      setUser(data.user);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const login = useCallback(async (email: string, password: string) => {
    const data = await api<{ user: AuthUser }>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    setUser(data.user);
  }, []);

  const register = useCallback(
    async (
      firstName: string,
      lastName: string,
      email: string,
      password: string
    ) => {
      // Task 05 (H-5): the server answers 201 { message } — no user,
      // no session. Return the message; do NOT setUser (the account is
      // unverified and login is blocked until the emailed link is
      // clicked).
      const data = await api<{ message: string }>("/api/v1/auth/register", {
        method: "POST",
        body: JSON.stringify({ firstName, lastName, email, password }),
      });
      return data.message;
    },
    []
  );

  const logout = useCallback(async () => {
    try {
      await api<{ ok: true }>("/api/v1/auth/logout", { method: "POST" });
    } finally {
      // Clear the user AND go to the landing page in the same tick.
      // Clearing first on a protected page lets ProtectedRoute render
      // <Navigate to="/login">, whose effect then wins over a later
      // navigate("/") from the caller — the user ended up on /login.
      // Navigating first is also wrong: Landing bounces a signed-in
      // user to /profile. Same-tick is the only race-free order.
      setUser(null);
      navigate("/", { replace: true });
    }
  }, [navigate]);

  const value = useMemo(
    () => ({ user, loading, login, register, logout, refresh }),
    [user, loading, login, register, logout, refresh]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
