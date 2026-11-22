/**
 * AI CV Builder (protected): guided CV creation with live preview.
 *
 * - Documents are stored server-side (/api/v1/cv-builder): create, rename,
 *   edit, duplicate, delete. Every section is editable; freshers can leave
 *   experience empty — nothing forces invented history.
 * - "AI assist" buttons call the provider's buildCVSection (Gemini when
 *   configured). In template/demo mode the server returns 503 and the UI
 *   says so honestly — suggestions are never faked.
 * - Three CSS-only templates: modern, minimal, professional.
 * - Download PDF produces a real text-based PDF from the structured
 *   content (jsPDF, client/src/lib/cvPdf.ts). Download HTML keeps the
 *   standalone-file option. Print shows only the CV preview, via the
 *   @media print rule below — not the editor chrome.
 * - "Import from uploaded CV" seeds a new document from an uploaded CV's
 *   extracted/corrected fields (POST /api/v1/cv-builder/import-from-cv);
 *   corrections win, nothing is invented.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import ConfirmModal from "../components/ConfirmModal";
import {
  buildCvPdf,
  cvPdfFilename,
  cvPdfToBlob,
  type CvPdfContent,
} from "../lib/cvPdf";
import { FONT, useTheme } from "./theme";

interface DocSummary {
  id: number;
  title: string;
  template: string;
  updatedAt: string;
}

interface UploadedCvSummary {
  id: number;
  originalFilename: string;
}

/** Builder content shape — shared with the PDF generator (cvPdf.ts). */
type CvContent = CvPdfContent;
interface DocFull extends DocSummary {
  content: CvContent | null;
  createdAt: string;
}
interface AssistSuggestion {
  heading: string;
  lines: string[];
}

const TEMPLATES = [
  { value: "modern", label: "Modern" },
  { value: "minimal", label: "Minimal" },
  { value: "professional", label: "Professional" },
];

const ASSISTABLE: { section: string; label: string }[] = [
  { section: "summary", label: "Summary" },
  { section: "skills", label: "Skills wording" },
  { section: "experience", label: "Experience bullets" },
  { section: "projects", label: "Project descriptions" },
];

function emptyContent(): CvContent {
  return {
    fullName: "",
    email: "",
    phone: "",
    headline: "",
    summary: "",
    targetRole: "",
    education: [],
    skills: [],
    projects: [],
    experience: [],
    certifications: [],
    languages: [],
  };
}

function splitLines(v: string): string[] {
  return v
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

const row2: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "1fr 1fr",
  gap: "0.6rem",
};

const layout: CSSProperties = {
  display: "grid",
  // Task 10 (issue #7): fixed 300px + 1fr overflowed on narrower
  // screens; minmax(0, …) lets both columns shrink instead of
  // pushing the editor off-screen.
  gridTemplateColumns: "minmax(0, 300px) minmax(0, 1fr)",
  gap: "1rem",
  alignItems: "start",
};

const editorPreview: CSSProperties = {
  display: "grid",
  // Task 10 (issue #7): editor + preview side by side when there is
  // room, stacked when there is not — instead of two squeezed
  // half-width columns on every screen.
  gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
  gap: "1rem",
  alignItems: "start",
};

/**
 * Task 05 (H-7): printing must show ONLY the CV preview, not the whole
 * builder page (editor, document list, buttons). The preview root carries
 * className "cv-print-area"; everything else is hidden in print.
 */
const PRINT_CSS = `
@media print {
  body * { visibility: hidden !important; }
  .cv-print-area, .cv-print-area * { visibility: visible !important; }
  .cv-print-area {
    position: absolute !important;
    left: 0 !important;
    top: 0 !important;
    width: 100% !important;
    border: none !important;
    border-radius: 0 !important;
  }
}
`;

export default function CvBuilder() {
  const { styles, tokens } = useTheme();
  const pageWrap = styles.pageWrap;
  const card: CSSProperties = {
    ...styles.card,
    margin: "2rem auto",
    padding: "2rem",
  };
  const title: CSSProperties = {
    margin: "0 0 0.4rem",
    fontSize: "1.6rem",
    color: tokens.text,
  };
  const subtitle: CSSProperties = {
    margin: "0 0 1.5rem",
    color: tokens.textSecondary,
  };
  const label: CSSProperties = {
    display: "block",
    fontSize: "0.85rem",
    fontWeight: 600,
    margin: "0.9rem 0 0.3rem",
    color: tokens.text,
  };
  const input = styles.input;
  const button: CSSProperties = {
    ...styles.buttonPrimary,
    width: "100%",
    marginTop: "1.25rem",
  };
  const buttonDisabled: CSSProperties = {
    ...button,
    opacity: 0.55,
    cursor: "not-allowed",
  };
  const errorBox: CSSProperties = {
    marginTop: "1rem",
    padding: "0.7rem 0.9rem",
    borderRadius: 8,
    background: "rgba(220, 38, 38, 0.10)",
    color: tokens.danger,
    border: "1px solid rgba(220, 38, 38, 0.35)",
    fontSize: "0.9rem",
  };
  const successBox: CSSProperties = {
    marginTop: "1rem",
    padding: "0.7rem 0.9rem",
    borderRadius: 8,
    background: "rgba(22, 163, 74, 0.10)",
    color: tokens.success,
    border: "1px solid rgba(22, 163, 74, 0.35)",
    fontSize: "0.9rem",
  };
  const link: CSSProperties = { color: tokens.link, fontWeight: 600 };
  const sectionHead: CSSProperties = {
    margin: "1.4rem 0 0.6rem",
    fontSize: "1rem",
    fontWeight: 700,
    color: tokens.text,
  };
  const smallBtn: CSSProperties = {
    // Task 10 (issue #7): smallBtn used to spread ...button, whose
    // width is 100% — so EVERY "small" button (template picker, action
    // row, AI assist, Create) rendered as a full-width bar, stacked
    // into a wall of wide buttons with the labels hard to scan. A small
    // button sizes to its label.
    ...styles.buttonPrimary,
    width: "auto",
    marginTop: 0,
    padding: "0.35rem 0.7rem",
    fontSize: "0.82rem",
  };
  const dangerBtn: CSSProperties = {
    ...smallBtn,
    background: "rgba(220, 38, 38, 0.10)",
    color: tokens.danger,
    border: "1px solid rgba(220, 38, 38, 0.35)",
  };
  const assistBox: CSSProperties = {
    background: "rgba(59, 130, 246, 0.10)",
    border: "1px solid rgba(59, 130, 246, 0.35)",
    borderRadius: 10,
    padding: "0.8rem",
    marginTop: "0.6rem",
    fontSize: "0.88rem",
  };
  const [docs, setDocs] = useState<DocSummary[] | null>(null);
  const [activeId, setActiveId] = useState<number | null>(null);
  // Live interview end screen opens /cv-builder?doc=<id> (a document
  // just imported from the uploaded CV) — select that one first.
  const [searchParams] = useSearchParams();
  const docParam = Number(searchParams.get("doc"));
  const [content, setContent] = useState<CvContent>(emptyContent());
  const [docTitle, setDocTitle] = useState("");
  const [template, setTemplate] = useState("modern");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [assistSection, setAssistSection] = useState<string | null>(null);
  const [assistBullets, setAssistBullets] = useState("");
  const [assistLoading, setAssistLoading] = useState(false);
  const [suggestion, setSuggestion] = useState<AssistSuggestion | null>(null);
  const [newTitle, setNewTitle] = useState("");
  const [uploadedCvs, setUploadedCvs] = useState<UploadedCvSummary[] | null>(
    null
  );
  const [importCvId, setImportCvId] = useState("");
  const [importing, setImporting] = useState(false);
  // M-B27: the delete-document confirmation is an in-app modal, not
  // window.confirm — the pending flag waits here until confirmed.
  const [pendingDelete, setPendingDelete] = useState(false);

  const initialized = useRef(false);
  const loadUploadedCvs = useCallback(async () => {
    try {
      const data = await api<{ cvs: UploadedCvSummary[] }>("/api/v1/cvs");
      setUploadedCvs(data.cvs);
    } catch {
      // Import is optional — a failed list load hides the section rather
      // than breaking the whole builder page.
      setUploadedCvs(null);
    }
  }, []);

  useEffect(() => {
    loadUploadedCvs();
  }, [loadUploadedCvs]);
  const loadList = useCallback(async () => {
    try {
      const data = await api<{ documents: DocSummary[] }>("/api/v1/cv-builder");
      setDocs(data.documents);
      if (!initialized.current) {
        initialized.current = true;
        const wanted =
          Number.isInteger(docParam) && docParam > 0
            ? data.documents.find((d) => d.id === docParam)
            : undefined;
        if (wanted) setActiveId(wanted.id);
        else if (data.documents.length > 0) setActiveId(data.documents[0].id);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load documents.");
    } finally {
      setLoading(false);
    }
  }, [docParam]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  const loadDoc = useCallback(async (id: number) => {
    setError(null);
    setNotice(null);
    setSuggestion(null);
    try {
      const data = await api<{ document: DocFull }>(
        `/api/v1/cv-builder/${id}`
      );
      setDocTitle(data.document.title);
      setTemplate(data.document.template);
      setContent({ ...emptyContent(), ...(data.document.content ?? {}) });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load document.");
    }
  }, []);

  useEffect(() => {
    if (activeId !== null) loadDoc(activeId);
  }, [activeId, loadDoc]);

  function set<K extends keyof CvContent>(key: K, value: CvContent[K]) {
    setContent((c) => ({ ...c, [key]: value }));
  }

  async function handleCreate() {
    setError(null);
    try {
      const data = await api<{ document: DocFull }>("/api/v1/cv-builder", {
        method: "POST",
        body: JSON.stringify({
          title: newTitle.trim() || "Untitled CV",
          template: "modern",
        }),
      });
      setNewTitle("");
      setDocs((d) => [data.document, ...(d ?? [])]);
      setActiveId(data.document.id);
      setNotice("CV created.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create CV.");
    }
  }

  async function handleSave() {
    if (activeId === null) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const data = await api<{ document: DocFull }>(
        `/api/v1/cv-builder/${activeId}`,
        {
          method: "PUT",
          body: JSON.stringify({ title: docTitle, template, content }),
        }
      );
      setDocs((d) =>
        (d ?? []).map((x) =>
          x.id === activeId
            ? {
                ...x,
                title: data.document.title,
                template: data.document.template,
                updatedAt: data.document.updatedAt,
              }
            : x
        )
      );
      setNotice("Draft saved.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDuplicate() {
    if (activeId === null) return;
    try {
      const data = await api<{ document: DocFull }>(
        `/api/v1/cv-builder/${activeId}/duplicate`,
        { method: "POST" }
      );
      setDocs((d) => [data.document, ...(d ?? [])]);
      setActiveId(data.document.id);
      setNotice("Duplicated.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to duplicate.");
    }
  }

  // M-B27: open the modal; the DELETE runs only from its onConfirm.
  async function handleDelete() {
    if (activeId === null) return;
    setPendingDelete(true);
  }

  async function performDelete() {
    if (activeId === null) return;
    try {
      await api(`/api/v1/cv-builder/${activeId}`, { method: "DELETE" });
      setDocs((d) => (d ?? []).filter((x) => x.id !== activeId));
      setActiveId(null);
      setContent(emptyContent());
      setNotice("Deleted.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete.");
    }
  }

  async function handleAssist(section: string) {
    const bullets = splitLines(assistBullets);
    if (bullets.length === 0) {
      setError("Write at least one key point (one per line) for the AI to work with.");
      return;
    }
    setAssistLoading(true);
    setError(null);
    setSuggestion(null);
    try {
      const data = await api<{ suggestion: AssistSuggestion }>(
        "/api/v1/cv-builder/assist",
        {
          method: "POST",
          body: JSON.stringify({
            section,
            userBullets: bullets,
            targetRole: content.targetRole || undefined,
          }),
        }
      );
      setSuggestion(data.suggestion);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "AI assist failed. Try again."
      );
    } finally {
      setAssistLoading(false);
    }
  }

  function applySuggestion(section: string) {
    if (!suggestion) return;
    const text = suggestion.lines.join("\n");
    if (section === "summary") set("summary", text);
    else if (section === "skills")
      set("skills", [...content.skills, ...suggestion.lines]);
    else if (section === "experience")
      set("experience", [
        ...content.experience,
        {
          title: "",
          company: "",
          years: "",
          details: text,
        },
      ]);
    else if (section === "projects")
      set("projects", [
        ...content.projects,
        { name: suggestion.heading || "Project", description: text },
      ]);
    setSuggestion(null);
    setAssistBullets("");
    setNotice("Suggestion applied — review and edit it before saving.");
  }

  async function handleImport() {
    const cvId = Number(importCvId);
    if (!cvId) return;
    setImporting(true);
    setError(null);
    setNotice(null);
    try {
      const data = await api<{
        document: DocFull;
        importedFrom: {
          cvId: number;
          originalFilename: string;
          fieldsImported: number;
          experienceYears: number | null;
          usedCorrections: boolean;
        };
      }>("/api/v1/cv-builder/import-from-cv", {
        method: "POST",
        body: JSON.stringify({ cvId }),
      });
      setDocs((d) => [
        {
          id: data.document.id,
          title: data.document.title,
          template: data.document.template,
          updatedAt: data.document.updatedAt,
        },
        ...(d ?? []),
      ]);
      setActiveId(data.document.id);
      setImportCvId("");
      const imp = data.importedFrom;
      setNotice(
        `Imported ${imp.fieldsImported} detail${imp.fieldsImported === 1 ? "" : "s"} from "${imp.originalFilename}"${imp.usedCorrections ? " (your corrections)" : ""}. ` +
          (imp.experienceYears !== null
            ? `${imp.experienceYears} year${imp.experienceYears === 1 ? "" : "s"} of experience noted in the headline — add each role under Experience. `
            : "Add your roles under Experience. ") +
          "Review everything before saving."
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to import CV.");
    } finally {
      setImporting(false);
    }
  }

  /** Real PDF export (Task 05 H-7): text-based PDF from the structured
   *  content — not a screenshot, so the text stays selectable. */
  function downloadPdf() {
    const doc = buildCvPdf(content);
    const blob = cvPdfToBlob(doc);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = cvPdfFilename(content, docTitle);
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function downloadHtml() {
    const html = buildStandaloneHtml(docTitle || "CV", content, template);
    const blob = new Blob([html], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(content.fullName || docTitle || "cv").replace(/[^\w\-]+/g, "-")}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  if (loading) {
    return (
      <div style={pageWrap}>
        <p style={{ color: tokens.textSecondary, fontFamily: FONT }}>Loading CV builder…</p>
      </div>
    );
  }

  return (
    <div style={pageWrap}>
      <style>{PRINT_CSS}</style>
      <ConfirmModal
        open={pendingDelete}
        title="Delete document?"
        message={`Delete "${docTitle}"? This cannot be undone.`}
        confirmLabel="Delete"
        onConfirm={() => {
          setPendingDelete(false);
          void performDelete();
        }}
        onCancel={() => setPendingDelete(false)}
      />
      <main style={{ ...card, maxWidth: 1180 }}>
        <h1 style={title}>AI CV Builder</h1>
        <p style={subtitle}>
          Build your CV section by section, preview it live, and download it
          as a real PDF (or as HTML). AI suggestions only rephrase{" "}
          <em>your</em> facts — never invent degrees, employers, or skills.
        </p>
        {error && (
          <div style={errorBox} role="alert">
            {error}
          </div>
        )}
        {notice && <div style={successBox} role="status">{notice}</div>}

        <div style={layout}>
          {/* Document list */}
          <aside>
            <h2 style={{ ...sectionHead, marginTop: 0 }}>My CVs</h2>
            {(docs ?? []).map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => setActiveId(d.id)}
                style={{
                  display: "block",
                  width: "100%",
                  textAlign: "left",
                  padding: "0.6rem 0.7rem",
                  marginBottom: "0.4rem",
                  borderRadius: 10,
                  border:
                    d.id === activeId
                      ? `1px solid ${tokens.accent}`
                      : `1px solid ${tokens.border}`,
                  background: d.id === activeId ? "rgba(59, 130, 246, 0.10)" : tokens.card,
                  cursor: "pointer",
                  fontFamily: FONT,
                }}
              >
                <strong style={{ display: "block", fontSize: "0.92rem" }}>
                  {d.title}
                </strong>
                <span style={{ fontSize: "0.78rem", color: tokens.textSecondary }}>
                  {d.template}
                </span>
              </button>
            ))}
            {(docs ?? []).length === 0 && (
              <p style={{ color: tokens.textSecondary, fontSize: "0.9rem" }}>
                No CVs yet — create your first one below.
              </p>
            )}
            <div style={{ display: "flex", gap: "0.4rem", marginTop: "0.6rem" }}>
              <input
                style={{ ...input, flex: 1 }}
                placeholder="New CV title"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                aria-label="New CV title"
              />
              <button type="button" style={smallBtn} onClick={handleCreate}>
                Create
              </button>
            </div>
            <h2 style={sectionHead}>Import from uploaded CV</h2>
            {uploadedCvs === null ? (
              <p style={{ color: tokens.textSecondary, fontSize: "0.85rem" }}>
                Uploaded CVs could not be loaded — you can still build a CV
                from scratch.
              </p>
            ) : uploadedCvs.length === 0 ? (
              <p style={{ color: tokens.textSecondary, fontSize: "0.85rem" }}>
                No uploaded CVs yet — upload one on the{" "}
                <Link to="/live-interview" style={link}>
                  interview
                </Link>{" "}
                page first.
              </p>
            ) : (
              <>
                <select
                  style={{ ...input, marginBottom: "0.4rem" }}
                  value={importCvId}
                  onChange={(e) => setImportCvId(e.target.value)}
                  aria-label="Uploaded CV to import"
                >
                  <option value="">Choose an uploaded CV…</option>
                  {uploadedCvs.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.originalFilename}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  style={importing ? buttonDisabled : smallBtn}
                  onClick={handleImport}
                  disabled={!importCvId || importing}
                >
                  {importing ? "Importing…" : "Import"}
                </button>
                <p style={{ fontSize: "0.82rem", color: tokens.textSecondary }}>
                  Starts a new CV from the uploaded file's extracted details
                  (your corrections win). Nothing is invented.
                </p>
              </>
            )}
            <p style={{ marginTop: "1rem", fontSize: "0.85rem" }}>
              <Link to="/live-interview" style={link}>
                ← Back to interview
              </Link>
            </p>
          </aside>

          {/* Editor + preview */}
          <div>
            {activeId === null ? (
              <p style={{ color: tokens.textSecondary }}>
                Select a CV on the left, or create a new one to start.
              </p>
            ) : (
              <>
                <div
                  style={{
                    display: "flex",
                    gap: "0.5rem",
                    flexWrap: "wrap",
                    alignItems: "center",
                    marginBottom: "0.5rem",
                  }}
                >
                  <input
                    style={{ ...input, maxWidth: 260 }}
                    value={docTitle}
                    onChange={(e) => setDocTitle(e.target.value)}
                    aria-label="CV title"
                  />
                  {TEMPLATES.map((t) => (
                    <button
                      key={t.value}
                      type="button"
                      onClick={() => setTemplate(t.value)}
                      style={{
                        ...smallBtn,
                        background:
                          template === t.value ? tokens.accent : tokens.card,
                        color: template === t.value ? "#ffffff" : tokens.text,
                        border: `1px solid ${tokens.borderStrong}`,
                      }}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <div
                  style={{
                    display: "flex",
                    gap: "0.5rem",
                    flexWrap: "wrap",
                    marginBottom: "1rem",
                  }}
                >
                  <button
                    type="button"
                    style={saving ? buttonDisabled : smallBtn}
                    onClick={handleSave}
                    disabled={saving}
                  >
                    {saving ? "Saving…" : "Save draft"}
                  </button>
                  <button type="button" style={smallBtn} onClick={handleDuplicate}>
                    Duplicate
                  </button>
                  <button type="button" style={smallBtn} onClick={downloadPdf}>
                    Download PDF
                  </button>
                  <button type="button" style={smallBtn} onClick={downloadHtml}>
                    Download HTML
                  </button>
                  <button
                    type="button"
                    style={smallBtn}
                    onClick={() => window.print()}
                  >
                    Print
                  </button>
                  <button type="button" style={dangerBtn} onClick={handleDelete}>
                    Delete
                  </button>
                </div>

                <div style={editorPreview}>
                  <div>
                    <h2 style={sectionHead}>Personal info</h2>
                    <label style={label}>Full name</label>
                    <input
                      style={input}
                      value={content.fullName}
                      onChange={(e) => set("fullName", e.target.value)}
                    />
                    <div style={row2}>
                      <div>
                        <label style={label}>Email</label>
                        <input
                          style={input}
                          value={content.email}
                          onChange={(e) => set("email", e.target.value)}
                        />
                      </div>
                      <div>
                        <label style={label}>Phone</label>
                        <input
                          style={input}
                          value={content.phone}
                          onChange={(e) => set("phone", e.target.value)}
                        />
                      </div>
                    </div>
                    <label style={label}>Professional headline</label>
                    <input
                      style={input}
                      value={content.headline}
                      onChange={(e) => set("headline", e.target.value)}
                      placeholder="e.g. CS student · React & Python"
                    />
                    <label style={label}>Target role</label>
                    <input
                      style={input}
                      value={content.targetRole}
                      onChange={(e) => set("targetRole", e.target.value)}
                      placeholder="e.g. Frontend Developer"
                    />

                    <h2 style={sectionHead}>Summary</h2>
                    <textarea
                      style={{ ...input, minHeight: 90 }}
                      value={content.summary}
                      onChange={(e) => set("summary", e.target.value)}
                      placeholder="2–4 sentences about you…"
                    />

                    <h2 style={sectionHead}>AI writing assist</h2>
                    <p style={{ fontSize: "0.85rem", color: tokens.textSecondary }}>
                      Pick a section, list your key points (one per line), and
                      get phrasing help. Requires a configured AI provider;
                      everything stays editable.
                    </p>
                    <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
                      {ASSISTABLE.map((a) => (
                        <button
                          key={a.section}
                          type="button"
                          onClick={() => {
                            setAssistSection(a.section);
                            setSuggestion(null);
                          }}
                          style={{
                            ...smallBtn,
                            background:
                              assistSection === a.section
                                ? tokens.accent
                                : tokens.card,
                            color:
                              assistSection === a.section
                                ? "#ffffff"
                                : tokens.text,
                            border: `1px solid ${tokens.borderStrong}`,
                          }}
                        >
                          {a.label}
                        </button>
                      ))}
                    </div>
                    {assistSection && (
                      <div style={{ marginTop: "0.6rem" }}>
                        <textarea
                          style={{ ...input, minHeight: 70 }}
                          value={assistBullets}
                          onChange={(e) => setAssistBullets(e.target.value)}
                          placeholder={"Your key points, one per line:\n• Built a todo app in React\n• 6-month web dev course"}
                          aria-label="Key points for AI assist"
                        />
                        <button
                          type="button"
                          style={assistLoading ? buttonDisabled : smallBtn}
                          onClick={() => handleAssist(assistSection)}
                          disabled={assistLoading}
                        >
                          {assistLoading ? "Thinking…" : "Get AI suggestion"}
                        </button>
                      </div>
                    )}
                    {suggestion && assistSection && (
                      <div style={assistBox}>
                        <strong>{suggestion.heading}</strong>
                        <ul style={{ margin: "0.4rem 0", paddingLeft: "1.1rem" }}>
                          {suggestion.lines.map((l, i) => (
                            <li key={i}>{l}</li>
                          ))}
                        </ul>
                        <div style={{ display: "flex", gap: "0.4rem" }}>
                          <button
                            type="button"
                            style={smallBtn}
                            onClick={() => applySuggestion(assistSection)}
                          >
                            Use this
                          </button>
                          <button
                            type="button"
                            style={smallBtn}
                            onClick={() => setSuggestion(null)}
                          >
                            Dismiss
                          </button>
                        </div>
                      </div>
                    )}

                    <ListEditor
                      title="Education"
                      items={content.education}
                      onChange={(v) => set("education", v)}
                      fields={[
                        { key: "school", label: "School / university" },
                        { key: "degree", label: "Degree" },
                        { key: "years", label: "Years" },
                      ]}
                      empty={{ school: "", degree: "", years: "" }}
                    />
                    <ListEditor
                      title="Projects"
                      items={content.projects}
                      onChange={(v) => set("projects", v)}
                      fields={[
                        { key: "name", label: "Project name" },
                        { key: "description", label: "Description" },
                      ]}
                      empty={{ name: "", description: "" }}
                    />
                    <ListEditor
                      title="Experience (optional — leave empty if fresher)"
                      items={content.experience}
                      onChange={(v) => set("experience", v)}
                      fields={[
                        { key: "title", label: "Job title" },
                        { key: "company", label: "Company" },
                        { key: "years", label: "Years" },
                        { key: "details", label: "What you did" },
                      ]}
                      empty={{ title: "", company: "", years: "", details: "" }}
                    />

                    <h2 style={sectionHead}>Skills (comma separated)</h2>
                    <input
                      style={input}
                      value={content.skills.join(", ")}
                      onChange={(e) =>
                        set(
                          "skills",
                          e.target.value
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean)
                        )
                      }
                      placeholder="React, Python, SQL"
                    />
                    <h2 style={sectionHead}>Certifications (comma separated)</h2>
                    <input
                      style={input}
                      value={content.certifications.join(", ")}
                      onChange={(e) =>
                        set(
                          "certifications",
                          e.target.value
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean)
                        )
                      }
                    />
                    <h2 style={sectionHead}>Languages (comma separated)</h2>
                    <input
                      style={input}
                      value={content.languages.join(", ")}
                      onChange={(e) =>
                        set(
                          "languages",
                          e.target.value
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean)
                        )
                      }
                      placeholder="English, Urdu"
                    />
                  </div>

                  <div>
                    <h2 style={sectionHead}>Live preview</h2>
                    <CvPreview
                      content={content}
                      template={template}
                      title={docTitle}
                    />
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

/** Generic dynamic list editor for education/projects/experience. */
function ListEditor<T extends Record<string, string>>({
  title,
  items,
  onChange,
  fields,
  empty,
}: {
  title: string;
  items: T[];
  onChange: (v: T[]) => void;
  fields: { key: keyof T & string; label: string }[];
  empty: T;
}) {
  const { styles, tokens } = useTheme();
  const label: CSSProperties = {
    display: "block",
    fontSize: "0.85rem",
    fontWeight: 600,
    margin: "0.9rem 0 0.3rem",
    color: tokens.text,
  };
  const input = styles.input;
  const sectionHead: CSSProperties = {
    margin: "1.4rem 0 0.6rem",
    fontSize: "1rem",
    fontWeight: 700,
    color: tokens.text,
  };
  const smallBtn: CSSProperties = {
    ...styles.buttonPrimary,
    width: "auto",
    marginTop: 0,
    padding: "0.35rem 0.7rem",
    fontSize: "0.82rem",
  };
  const dangerBtn: CSSProperties = {
    ...smallBtn,
    background: "rgba(220, 38, 38, 0.10)",
    color: tokens.danger,
    border: "1px solid rgba(220, 38, 38, 0.35)",
  };
  const entryBox: CSSProperties = {
    border: `1px solid ${tokens.border}`,
    borderRadius: 10,
    padding: "0.7rem",
    marginBottom: "0.6rem",
    background: tokens.bgSecondary,
  };
  function update(i: number, key: keyof T & string, value: string) {
    onChange(items.map((it, j) => (j === i ? { ...it, [key]: value } : it)));
  }
  return (
    <div>
      <h2 style={sectionHead}>{title}</h2>
      {items.map((item, i) => (
        <div key={i} style={entryBox}>
          {fields.map((f) => (
            <div key={f.key} style={{ marginBottom: "0.4rem" }}>
              <label style={{ ...label, margin: "0 0 0.2rem" }}>
                {f.label}
              </label>
              <input
                style={input}
                value={item[f.key]}
                onChange={(e) => update(i, f.key, e.target.value)}
              />
            </div>
          ))}
          <button
            type="button"
            style={dangerBtn}
            onClick={() => onChange(items.filter((_, j) => j !== i))}
          >
            Remove
          </button>
        </div>
      ))}
      <button
        type="button"
        style={smallBtn}
        onClick={() => onChange([...items, { ...empty }])}
      >
        + Add
      </button>
    </div>
  );
}

/** Live CV preview — three CSS-only template variants. */
function CvPreview({
  content,
  template,
  title,
}: {
  content: CvContent;
  template: string;
  title: string;
}) {
  const head: CSSProperties =
    template === "professional"
      ? { background: "#182033", color: "#fff", padding: "1.2rem" }
      : template === "minimal"
        ? { padding: "0.4rem 0", borderBottom: "2px solid #182033" }
        : { background: "#4F7CFF", color: "#fff", padding: "1.2rem" };
  const headName: CSSProperties = {
    margin: 0,
    fontSize: "1.4rem",
    color: template === "minimal" ? "#182033" : "#fff",
  };
  const h3: CSSProperties = {
    fontSize: "0.95rem",
    textTransform: "uppercase",
    letterSpacing: "0.08em",
    color: template === "modern" ? "#4F7CFF" : "#182033",
    borderBottom:
      template === "minimal" ? "1px solid #e6eaf2" : "none",
    paddingBottom: template === "minimal" ? "0.3rem" : 0,
    margin: "1rem 0 0.4rem",
  };
  const body: CSSProperties = {
    border: "1px solid #e6eaf2",
    borderRadius: 12,
    overflow: "hidden",
    background: "#fff",
    fontFamily: FONT,
    fontSize: "0.88rem",
    color: "#182033",
  };
  const muted: CSSProperties = {
    color: template === "minimal" ? "#64748B" : "inherit",
    opacity: template === "minimal" ? 1 : 0.85,
    fontSize: "0.82rem",
  };
  const contact = [content.email, content.phone].filter(Boolean).join(" · ");
  return (
    <div
      className="cv-print-area"
      style={body}
      aria-label={`CV preview (${title || "untitled"})`}
    >
      <div style={head}>
        <h2 style={headName}>{content.fullName || "Your Name"}</h2>
        {content.headline && <div style={muted}>{content.headline}</div>}
        {contact && <div style={muted}>{contact}</div>}
      </div>
      <div style={{ padding: "1rem 1.2rem" }}>
        {content.summary && (
          <>
            <h3 style={h3}>Summary</h3>
            <p style={{ margin: "0.3rem 0" }}>{content.summary}</p>
          </>
        )}
        {content.skills.length > 0 && (
          <>
            <h3 style={h3}>Skills</h3>
            <p style={{ margin: "0.3rem 0" }}>
              {content.skills.join(" · ")}
            </p>
          </>
        )}
        {content.experience.length > 0 && (
          <>
            <h3 style={h3}>Experience</h3>
            {content.experience.map((e, i) => (
              <div key={i} style={{ marginBottom: "0.5rem" }}>
                <strong>
                  {e.title}
                  {e.company ? ` — ${e.company}` : ""}
                </strong>
                {e.years && <span style={muted}> ({e.years})</span>}
                {e.details && (
                  <p style={{ margin: "0.2rem 0" }}>{e.details}</p>
                )}
              </div>
            ))}
          </>
        )}
        {content.projects.length > 0 && (
          <>
            <h3 style={h3}>Projects</h3>
            {content.projects.map((p, i) => (
              <div key={i} style={{ marginBottom: "0.5rem" }}>
                <strong>{p.name}</strong>
                {p.description && (
                  <p style={{ margin: "0.2rem 0" }}>{p.description}</p>
                )}
              </div>
            ))}
          </>
        )}
        {content.education.length > 0 && (
          <>
            <h3 style={h3}>Education</h3>
            {content.education.map((e, i) => (
              <div key={i} style={{ marginBottom: "0.4rem" }}>
                <strong>{e.school}</strong>
                {(e.degree || e.years) && (
                  <span style={muted}>
                    {" "}
                    — {[e.degree, e.years].filter(Boolean).join(", ")}
                  </span>
                )}
              </div>
            ))}
          </>
        )}
        {content.certifications.length > 0 && (
          <>
            <h3 style={h3}>Certifications</h3>
            <p style={{ margin: "0.3rem 0" }}>
              {content.certifications.join(" · ")}
            </p>
          </>
        )}
        {content.languages.length > 0 && (
          <>
            <h3 style={h3}>Languages</h3>
            <p style={{ margin: "0.3rem 0" }}>
              {content.languages.join(" · ")}
            </p>
          </>
        )}
      </div>
    </div>
  );
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Standalone printable HTML export of the CV. */
function buildStandaloneHtml(
  title: string,
  c: CvContent,
  template: string
): string {
  const accent = template === "professional" ? "#182033" : "#4F7CFF";
  const sec = (h: string, body: string) =>
    body ? `<h2>${h}</h2>${body}` : "";
  const p = (t: string) => (t ? `<p>${escapeHtml(t)}</p>` : "");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>${escapeHtml(title || "CV")}</title>
<style>body{font-family:system-ui,sans-serif;max-width:720px;margin:2rem auto;padding:0 1rem;color:#182033}
header{border-bottom:3px solid ${accent};padding-bottom:1rem;margin-bottom:1rem}
h1{margin:0;font-size:1.8rem}h2{font-size:1rem;text-transform:uppercase;letter-spacing:.06em;color:${accent};margin:1.2rem 0 .4rem}
.muted{color:#64748B;font-size:.9rem}</style></head><body>
<header><h1>${escapeHtml(c.fullName || "Your Name")}</h1>
${c.headline ? `<div>${escapeHtml(c.headline)}</div>` : ""}
${[c.email, c.phone].filter(Boolean).map(escapeHtml).join(" · ") ? `<div class="muted">${[c.email, c.phone].filter(Boolean).map(escapeHtml).join(" · ")}</div>` : ""}</header>
${sec("Summary", p(c.summary))}
${sec("Skills", c.skills.length ? p(c.skills.map(escapeHtml).join(" · ")) : "")}
${sec("Experience", c.experience.map((e) => `<p><strong>${escapeHtml(e.title)}${e.company ? " — " + escapeHtml(e.company) : ""}</strong> <span class="muted">${escapeHtml(e.years)}</span><br>${escapeHtml(e.details)}</p>`).join(""))}
${sec("Projects", c.projects.map((x) => `<p><strong>${escapeHtml(x.name)}</strong><br>${escapeHtml(x.description)}</p>`).join(""))}
${sec("Education", c.education.map((e) => `<p><strong>${escapeHtml(e.school)}</strong> <span class="muted">${escapeHtml([e.degree, e.years].filter(Boolean).join(", "))}</span></p>`).join(""))}
${sec("Certifications", c.certifications.length ? p(c.certifications.map(escapeHtml).join(" · ")) : "")}
${sec("Languages", c.languages.length ? p(c.languages.map(escapeHtml).join(" · ")) : "")}
</body></html>`;
}
