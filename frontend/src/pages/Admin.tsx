/**
 * Admin panel (/admin) — rendered only for role === "admin" (see AdminRoute
 * in App.tsx; non-admins get a "Not authorized" page, never a redirect).
 *
 * Tabs: Users (role management), Sessions (metadata only — the privacy rule
 * forbids showing transcripts or CV contents here), Contact (review/archive),
 * Audit log. Every mutation is audit-logged server-side.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { api, languageLabel, statusLabel } from "../lib/api";
import ConfirmModal from "../components/ConfirmModal";
import { useTheme } from "./theme";
import type { ThemeStyles } from "./theme";

/**
 * Batch B: theme-aware styles (was `./styles`, light-only). Restyle
 * only — all four tabs, `role="tablist"` / `aria-label="Admin sections"`
 * semantics, tables and handlers are unchanged.
 */
const titleStyle = (s: ThemeStyles): React.CSSProperties => ({
  margin: "0 0 0.4rem",
  fontSize: "1.6rem",
  color: s.tokens.text,
});

const errorBoxStyle = (s: ThemeStyles): React.CSSProperties => ({
  marginTop: "1rem",
  padding: "0.7rem 0.9rem",
  borderRadius: 8,
  background: s.theme === "dark" ? "#450A0A" : "#FEF2F2",
  color: s.theme === "dark" ? "#FCA5A5" : "#991B1B",
  fontSize: "0.9rem",
});

const successBoxStyle = (s: ThemeStyles): React.CSSProperties => ({
  marginTop: "1rem",
  padding: "0.7rem 0.9rem",
  borderRadius: 8,
  background: s.theme === "dark" ? "#052E16" : "#F0FDF4",
  color: s.theme === "dark" ? "#86EFAC" : "#166534",
  fontSize: "0.9rem",
});

const linkStyle = (s: ThemeStyles): React.CSSProperties => ({
  color: s.tokens.link,
  fontWeight: 600,
});

/** Green for the "reviewed" contact status. */
const reviewedStyle = (s: ThemeStyles): React.CSSProperties => ({
  color: s.theme === "dark" ? "#86EFAC" : "#047857",
});

type Tab = "stats" | "users" | "sessions" | "contact" | "audit";

interface AdminUser {
  id: number;
  name: string;
  email: string;
  role: string;
  createdAt: string;
}

interface AdminSession {
  id: number;
  userId: number;
  userEmail: string;
  status: string;
  interviewLanguage: string;
  feedbackLanguage: string;
  totalQuestions: number;
  answered: number;
  avgOverallScore: number | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

interface ContactMessage {
  id: number;
  name: string;
  email: string;
  message: string;
  status: string;
  createdAt: string;
}

interface AuditLog {
  id: number;
  actorUserId: number | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

const tabBarStyle = (_s: ThemeStyles): React.CSSProperties => ({
  display: "flex",
  gap: "0.5rem",
  margin: "1.25rem 0",
  flexWrap: "wrap",
});

const tabButtonStyle = (s: ThemeStyles, active: boolean): React.CSSProperties => ({
  padding: "0.5rem 1rem",
  borderRadius: 8,
  fontSize: "0.9rem",
  fontWeight: 700,
  cursor: "pointer",
  fontFamily: "inherit",
  background: active ? s.tokens.accent : s.tokens.card,
  color: active ? "#ffffff" : s.tokens.text,
  border: active ? "none" : `1px solid ${s.tokens.borderStrong}`,
});

const tableStyle = (_s: ThemeStyles): React.CSSProperties => ({
  width: "100%",
  borderCollapse: "collapse",
  fontSize: "0.88rem",
  marginTop: "0.75rem",
});

const thStyle = (s: ThemeStyles): React.CSSProperties => ({
  textAlign: "left",
  padding: "0.5rem",
  borderBottom: `2px solid ${s.tokens.border}`,
  color: s.tokens.textSecondary,
  fontSize: "0.78rem",
  textTransform: "uppercase",
  letterSpacing: "0.04em",
});

const tdStyle = (s: ThemeStyles): React.CSSProperties => ({
  padding: "0.55rem 0.5rem",
  borderBottom: `1px solid ${s.tokens.border}`,
  verticalAlign: "top",
});

const smallButtonStyle = (s: ThemeStyles): React.CSSProperties => ({
  padding: "0.35rem 0.7rem",
  fontSize: "0.82rem",
  fontWeight: 700,
  borderRadius: 6,
  border: `1px solid ${s.tokens.borderStrong}`,
  background: s.tokens.card,
  color: s.tokens.text,
  cursor: "pointer",
  fontFamily: "inherit",
  marginRight: "0.4rem",
});

const primarySmallStyle = (s: ThemeStyles): React.CSSProperties => ({
  ...smallButtonStyle(s),
  background: s.tokens.accent,
  border: "none",
  color: "#ffffff",
});

const pagerStyle = (s: ThemeStyles): React.CSSProperties => ({
  display: "flex",
  alignItems: "center",
  gap: "0.75rem",
  marginTop: "1rem",
  fontSize: "0.9rem",
  color: s.tokens.textSecondary,
});

function Pager({
  page,
  total,
  limit,
  onPage,
}: {
  page: number;
  total: number;
  limit: number;
  onPage: (page: number) => void;
}) {
  const { styles } = useTheme();
  const pager = pagerStyle(styles);
  const smallButton = smallButtonStyle(styles);
  const pages = Math.max(1, Math.ceil(total / limit));
  return (
    <div style={pager}>
      <button
        type="button"
        style={smallButton}
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
      >
        ← Prev
      </button>
      <span>
        Page {page} of {pages} · {total} total
      </span>
      <button
        type="button"
        style={smallButton}
        disabled={page >= pages}
        onClick={() => onPage(page + 1)}
      >
        Next →
      </button>
    </div>
  );
}

function UsersTab() {
  const { styles, tokens } = useTheme();
  const table = tableStyle(styles);
  const th = thStyle(styles);
  const td = tdStyle(styles);
  const input = styles.input;
  const errorBox = errorBoxStyle(styles);
  const successBox = successBoxStyle(styles);
  const primarySmall = primarySmallStyle(styles);
  const { user } = useAuth();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [roles, setRoles] = useState<Record<number, string>>({});
  // M-B27: the demote confirmation is an in-app modal, not
  // window.confirm — the pending user waits here until confirmed.
  const [pendingDemote, setPendingDemote] = useState<AdminUser | null>(null);
  const limit = 20;

  const load = useCallback(async (p: number) => {
    setError(null);
    try {
      const data = await api<{
        users: AdminUser[];
        page: number;
        limit: number;
        total: number;
      }>(`/api/v1/admin/users?page=${p}&limit=${limit}`);
      setUsers(data.users);
      setPage(data.page);
      setTotal(data.total);
      const initial: Record<number, string> = {};
      for (const u of data.users) initial[u.id] = u.role;
      setRoles(initial);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load users.");
    }
  }, []);

  useEffect(() => {
    void load(1);
  }, [load]);

  async function saveRole(u: AdminUser) {
    const newRole = roles[u.id];
    if (!newRole || newRole === u.role) return;
    setError(null);
    setNotice(null);
    // M-B27: demoting an admin is destructive — ask in the modal
    // instead of window.confirm. The PATCH runs only from onConfirm.
    if (newRole === "user") {
      setPendingDemote(u);
      return;
    }
    await performSaveRole(u);
  }

  async function performSaveRole(u: AdminUser) {
    const newRole = roles[u.id];
    if (!newRole || newRole === u.role) return;
    try {
      const data = await api<{ user: AdminUser }>(
        `/api/v1/admin/users/${u.id}/role`,
        { method: "PATCH", body: JSON.stringify({ role: newRole }) }
      );
      setUsers((prev) =>
        prev.map((x) => (x.id === u.id ? { ...x, role: data.user.role } : x))
      );
      setNotice(`Role updated for ${u.email}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Role change failed.");
    }
  }

  return (
    <div>
      {error && <div style={errorBox}>{error}</div>}
      {notice && <div style={successBox}>{notice}</div>}
      <ConfirmModal
        open={pendingDemote !== null}
        title="Demote admin?"
        message={
          pendingDemote
            ? `Demote ${pendingDemote.email} from admin to user?`
            : ""
        }
        confirmLabel="Demote"
        onConfirm={() => {
          const u = pendingDemote;
          setPendingDemote(null);
          if (u) void performSaveRole(u);
        }}
        onCancel={() => setPendingDemote(null)}
      />
      <table style={table}>
        <thead>
          <tr>
            <th style={th}>Name</th>
            <th style={th}>Email</th>
            <th style={th}>Role</th>
            <th style={th}>Joined</th>
            <th style={th}></th>
          </tr>
        </thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id}>
              <td style={td}>{u.name}</td>
              <td style={td}>
                {u.email}
                {user && u.id === user.id && (
                  <span style={{ color: tokens.textSecondary }}> (you)</span>
                )}
              </td>
              <td style={td}>
                <select
                  style={{ ...input, padding: "0.3rem 0.5rem", fontSize: "0.85rem" }}
                  value={roles[u.id] ?? u.role}
                  onChange={(e) =>
                    setRoles((prev) => ({ ...prev, [u.id]: e.target.value }))
                  }
                  aria-label={`Role for ${u.email}`}
                >
                  <option value="user">user</option>
                  <option value="admin">admin</option>
                </select>
              </td>
              <td style={td}>{new Date(u.createdAt).toLocaleDateString()}</td>
              <td style={td}>
                <button
                  type="button"
                  style={primarySmall}
                  disabled={(roles[u.id] ?? u.role) === u.role}
                  onClick={() => void saveRole(u)}
                >
                  Save
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <Pager page={page} total={total} limit={limit} onPage={(p) => void load(p)} />
    </div>
  );
}

function SessionsTab() {
  const { styles, tokens } = useTheme();
  const table = tableStyle(styles);
  const th = thStyle(styles);
  const td = tdStyle(styles);
  const input = styles.input;
  const errorBox = errorBoxStyle(styles);
  const primarySmall = primarySmallStyle(styles);
  const [sessions, setSessions] = useState<AdminSession[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("");
  const [userIdFilter, setUserIdFilter] = useState("");
  const limit = 20;

  // Filters are read via ref so typing in the user-ID box doesn't fire a
  // request per keystroke — they apply on mount and on "Apply filters".
  const filtersRef = useRef({ statusFilter: "", userIdFilter: "" });
  filtersRef.current = { statusFilter, userIdFilter };

  const load = useCallback(async (p: number) => {
    setError(null);
    try {
      const { statusFilter: sf, userIdFilter: uf } = filtersRef.current;
      const params = new URLSearchParams({
        page: String(p),
        limit: String(limit),
      });
      if (sf) params.set("status", sf);
      if (uf.trim()) params.set("userId", uf.trim());
      const data = await api<{
        sessions: AdminSession[];
        page: number;
        limit: number;
        total: number;
      }>(`/api/v1/admin/sessions?${params.toString()}`);
      setSessions(data.sessions);
      setPage(data.page);
      setTotal(data.total);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load sessions."
      );
    }
  }, []);

  useEffect(() => {
    void load(1);
  }, [load]);

  return (
    <div>
      <p style={{ fontSize: "0.85rem", color: tokens.textSecondary, margin: "0 0 0.5rem" }}>
        Metadata only — transcripts and CV contents are never shown here
        (privacy rule).
      </p>
      <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
        <select
          style={{ ...input, width: "auto" }}
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter by status"
        >
          <option value="">All statuses</option>
          <option value="completed">completed</option>
          <option value="awaiting_answer">awaiting_answer</option>
          <option value="paused">paused</option>
          <option value="interrupted">interrupted</option>
          <option value="failed">failed</option>
          <option value="created">created</option>
        </select>
        <input
          style={{ ...input, width: "auto" }}
          placeholder="User ID"
          value={userIdFilter}
          onChange={(e) => setUserIdFilter(e.target.value)}
          inputMode="numeric"
          aria-label="Filter by user ID"
        />
        <button
          type="button"
          style={primarySmall}
          onClick={() => void load(1)}
        >
          Apply filters
        </button>
      </div>
      {error && <div style={errorBox}>{error}</div>}
      <table style={table}>
        <thead>
          <tr>
            <th style={th}>ID</th>
            <th style={th}>User</th>
            <th style={th}>Status</th>
            <th style={th}>Language</th>
            <th style={th}>Answered</th>
            <th style={th}>Avg score</th>
            <th style={th}>Created</th>
          </tr>
        </thead>
        <tbody>
          {sessions.map((s) => (
            <tr key={s.id}>
              <td style={td}>#{s.id}</td>
              <td style={td}>
                {s.userEmail}
                <div style={{ color: tokens.textSecondary, fontSize: "0.78rem" }}>
                  id {s.userId}
                </div>
              </td>
              <td style={td}>{statusLabel(s.status)}</td>
              <td style={td}>{languageLabel(s.interviewLanguage)}</td>
              <td style={td}>
                {s.answered}/{s.totalQuestions}
              </td>
              <td style={td}>
                {s.avgOverallScore === null ? "—" : s.avgOverallScore.toFixed(2)}
              </td>
              <td style={td}>{new Date(s.createdAt).toLocaleDateString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {sessions.length === 0 && !error && (
        <p style={{ color: tokens.textSecondary, fontSize: "0.9rem" }}>No sessions found.</p>
      )}
      <Pager page={page} total={total} limit={limit} onPage={(p) => void load(p)} />
    </div>
  );
}

function ContactTab() {
  const { styles, tokens } = useTheme();
  const input = styles.input;
  const errorBox = errorBoxStyle(styles);
  const smallButton = smallButtonStyle(styles);
  const reviewed = reviewedStyle(styles);
  const [messages, setMessages] = useState<ContactMessage[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("");
  const limit = 20;

  const load = useCallback(
    async (p: number) => {
      setError(null);
      try {
        const params = new URLSearchParams({
          page: String(p),
          limit: String(limit),
        });
        if (statusFilter) params.set("status", statusFilter);
        const data = await api<{
          messages: ContactMessage[];
          page: number;
          limit: number;
          total: number;
        }>(`/api/v1/admin/contact?${params.toString()}`);
        setMessages(data.messages);
        setPage(data.page);
        setTotal(data.total);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Failed to load messages."
        );
      }
    },
    [statusFilter]
  );

  useEffect(() => {
    void load(1);
  }, [load]);

  async function setStatus(m: ContactMessage, status: string) {
    setError(null);
    try {
      const data = await api<{ message: ContactMessage }>(
        `/api/v1/admin/contact/${m.id}`,
        { method: "PATCH", body: JSON.stringify({ status }) }
      );
      setMessages((prev) =>
        prev.map((x) => (x.id === m.id ? data.message : x))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed.");
    }
  }

  return (
    <div>
      <select
        style={{ ...input, width: "auto" }}
        value={statusFilter}
        onChange={(e) => setStatusFilter(e.target.value)}
        aria-label="Filter by status"
      >
        <option value="">All statuses</option>
        <option value="new">new</option>
        <option value="reviewed">reviewed</option>
        <option value="archived">archived</option>
      </select>
      {error && <div style={errorBox}>{error}</div>}
      {messages.map((m) => (
        <div
          key={m.id}
          style={{
            border: `1px solid ${tokens.border}`,
            borderRadius: 12,
            padding: "0.9rem 1rem",
            marginTop: "0.75rem",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              gap: "0.5rem",
              flexWrap: "wrap",
            }}
          >
            <strong>
              {m.name} <span style={{ color: tokens.textSecondary }}>· {m.email}</span>
            </strong>
            <span
              style={{
                fontSize: "0.78rem",
                fontWeight: 700,
                textTransform: "uppercase",
                letterSpacing: "0.05em",
                color:
                  m.status === "new"
                    ? tokens.accent
                    : m.status === "reviewed"
                      ? reviewed.color
                      : tokens.textSecondary,
              }}
            >
              {m.status}
            </span>
          </div>
          <p style={{ fontSize: "0.92rem", margin: "0.5rem 0" }}>{m.message}</p>
          <div style={{ color: tokens.textSecondary, fontSize: "0.8rem" }}>
            {new Date(m.createdAt).toLocaleString()}
          </div>
          <div style={{ marginTop: "0.5rem" }}>
            {m.status !== "reviewed" && (
              <button
                type="button"
                style={smallButton}
                onClick={() => void setStatus(m, "reviewed")}
              >
                Mark reviewed
              </button>
            )}
            {m.status !== "archived" && (
              <button
                type="button"
                style={smallButton}
                onClick={() => void setStatus(m, "archived")}
              >
                Archive
              </button>
            )}
            {m.status !== "new" && (
              <button
                type="button"
                style={smallButton}
                onClick={() => void setStatus(m, "new")}
              >
                Reopen
              </button>
            )}
          </div>
        </div>
      ))}
      {messages.length === 0 && !error && (
        <p style={{ color: tokens.textSecondary, fontSize: "0.9rem" }}>No messages.</p>
      )}
      <Pager page={page} total={total} limit={limit} onPage={(p) => void load(p)} />
    </div>
  );
}

function AuditTab() {
  const { styles, tokens } = useTheme();
  const table = tableStyle(styles);
  const th = thStyle(styles);
  const td = tdStyle(styles);
  const input = styles.input;
  const errorBox = errorBoxStyle(styles);
  const primarySmall = primarySmallStyle(styles);
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [actionFilter, setActionFilter] = useState("");
  const limit = 20;

  // Read via ref so typing doesn't fire a request per keystroke — the
  // filter applies on mount and on "Apply".
  const filterRef = useRef("");
  filterRef.current = actionFilter;

  const load = useCallback(async (p: number) => {
    setError(null);
    try {
      const params = new URLSearchParams({
        page: String(p),
        limit: String(limit),
      });
      const af = filterRef.current.trim();
      if (af) params.set("action", af);
      const data = await api<{
        logs: AuditLog[];
        page: number;
        limit: number;
        total: number;
      }>(`/api/v1/admin/audit?${params.toString()}`);
      setLogs(data.logs);
      setPage(data.page);
      setTotal(data.total);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load audit log."
      );
    }
  }, []);

  useEffect(() => {
    void load(1);
  }, [load]);

  return (
    <div>
      <div style={{ display: "flex", gap: "0.75rem" }}>
        <input
          style={{ ...input, width: "auto", flex: 1 }}
          placeholder="Filter by action, e.g. admin.user.role_changed"
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          aria-label="Filter by action"
        />
        <button type="button" style={primarySmall} onClick={() => void load(1)}>
          Apply
        </button>
      </div>
      {error && <div style={errorBox}>{error}</div>}
      <table style={table}>
        <thead>
          <tr>
            <th style={th}>When</th>
            <th style={th}>Actor</th>
            <th style={th}>Action</th>
            <th style={th}>Target</th>
          </tr>
        </thead>
        <tbody>
          {logs.map((l) => (
            <tr key={l.id}>
              <td style={td}>{new Date(l.createdAt).toLocaleString()}</td>
              <td style={td}>
                {l.actorUserId === null ? "system" : `user #${l.actorUserId}`}
              </td>
              <td style={{ ...td, fontFamily: "monospace", fontSize: "0.82rem" }}>
                {l.action}
              </td>
              <td style={td}>
                {l.targetType ?? "—"}
                {l.targetId ? ` #${l.targetId}` : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {logs.length === 0 && !error && (
        <p style={{ color: tokens.textSecondary, fontSize: "0.9rem" }}>No audit entries.</p>
      )}
      <Pager page={page} total={total} limit={limit} onPage={(p) => void load(p)} />
    </div>
  );
}

interface AdminStats {
  users: { total: number; admins: number; newLast7Days: number };
  cvs: { total: number; ready: number; failed: number };
  liveInterviews: { total: number; last7Days: number };
  contactMessages: { total: number; new: number };
}

/** Stats tab (guide D-2): totals only, no personal data. */
function StatsTab() {
  const { styles } = useTheme();
  const errorBox = errorBoxStyle(styles);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    api<{ stats: AdminStats }>("/api/v1/admin/stats")
      .then((d) => alive && setStats(d.stats))
      .catch((err) => alive && setError(err instanceof Error ? err.message : "Failed to load stats."));
    return () => {
      alive = false;
    };
  }, []);
  if (error) return <div style={errorBox}>{error}</div>;
  if (!stats) return <p style={{ color: styles.tokens.textSecondary }}>Loading stats…</p>;
  const cards: Array<{ label: string; value: number; sub: string }> = [
    { label: "Users", value: stats.users.total, sub: `${stats.users.newLast7Days} new this week · ${stats.users.admins} admin` },
    { label: "Live interviews", value: stats.liveInterviews.total, sub: `${stats.liveInterviews.last7Days} this week` },
    { label: "CVs uploaded", value: stats.cvs.total, sub: `${stats.cvs.ready} ready · ${stats.cvs.failed} failed` },
    { label: "Contact messages", value: stats.contactMessages.total, sub: `${stats.contactMessages.new} new` },
  ];
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "1rem" }}>
      {cards.map((c) => (
        <div
          key={c.label}
          style={{ ...styles.card, padding: "1.1rem 1.25rem", color: styles.tokens.text }}
          aria-label={`${c.label}: ${c.value}`}
        >
          <div style={{ fontSize: 13, color: styles.tokens.textSecondary }}>{c.label}</div>
          <div style={{ fontSize: 30, fontWeight: 700, lineHeight: 1.2 }}>{c.value}</div>
          <div style={{ fontSize: 12, color: styles.tokens.textSecondary }}>{c.sub}</div>
        </div>
      ))}
    </div>
  );
}

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "stats", label: "Stats" },
  { id: "users", label: "Users" },
  { id: "sessions", label: "Sessions" },
  { id: "contact", label: "Contact" },
  { id: "audit", label: "Audit log" },
];

export default function Admin() {
  const { styles } = useTheme();
  const pageWrap = styles.pageWrap;
  const card = {
    ...styles.card,
    maxWidth: 860,
    margin: "10vh auto",
    padding: "2.5rem",
    lineHeight: 1.6,
    color: styles.tokens.text,
  };
  const title = titleStyle(styles);
  const link = linkStyle(styles);
  const tabBar = tabBarStyle(styles);
  const tabButton = (active: boolean) => tabButtonStyle(styles, active);
  const [tab, setTab] = useState<Tab>("stats");

  return (
    <div style={pageWrap}>
      <main style={{ ...card, maxWidth: 860 }}>
        <h1 style={title}>Admin panel</h1>
        <div style={tabBar} role="tablist" aria-label="Admin sections">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              style={tabButton(tab === t.id)}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === "stats" && <StatsTab />}
        {tab === "users" && <UsersTab />}
        {tab === "sessions" && <SessionsTab />}
        {tab === "contact" && <ContactTab />}
        {tab === "audit" && <AuditTab />}

        <p style={{ marginTop: "1.75rem", fontSize: "0.9rem" }}>
          <Link to="/dashboard" style={link}>
            ← Dashboard
          </Link>
        </p>
      </main>
    </div>
  );
}

/** Shown by AdminRoute in App.tsx when a signed-in non-admin visits /admin. */
export function NotAuthorized() {
  const { styles, tokens } = useTheme();
  const pageWrap = styles.pageWrap;
  const card = {
    ...styles.card,
    maxWidth: 440,
    margin: "10vh auto",
    padding: "2.5rem",
    lineHeight: 1.6,
    color: tokens.text,
  };
  const title = titleStyle(styles);
  const link = linkStyle(styles);
  return (
    <div style={pageWrap}>
      <main style={{ ...card, textAlign: "center" }}>
        <h1 style={title}>Not authorized</h1>
        <p style={{ color: tokens.textSecondary }}>
          This area is for administrators only.
        </p>
        <p>
          <Link to="/dashboard" style={link}>
            ← Back to dashboard
          </Link>
        </p>
      </main>
    </div>
  );
}
