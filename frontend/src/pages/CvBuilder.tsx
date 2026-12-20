/**
 * AI CV Builder (protected page, inside the slim AppShell).
 *
 * Flow, in three steps shown at the top of the page:
 *   1. Style  — pick one of 4 professional styles (Classic, Modern,
 *               Minimal, Executive) from cards with mini drawings.
 *   2. Details — fill in the form; the white A4 preview on the right
 *               updates live in the chosen style. "Change style" goes
 *               back to step 1 at any time.
 *   3. Download — a real text PDF in the same style (cvPdf.ts), an HTML
 *               file made from the preview itself, or Print.
 *
 * Data: documents are stored server-side (/api/v1/cv-builder) — create,
 * rename, save, duplicate, delete, and "Import from uploaded CV", which
 * seeds a document from the parsed CV (nothing invented). The live
 * interview end screen opens /cv-builder?doc=<id> for a just-imported CV,
 * which starts at the style step.
 *
 * HONESTY: AI assist only rephrases the user's own points. When no AI
 * provider is configured the server answers 503 and the message is shown
 * as-is — suggestions are never faked, and every suggestion is editable.
 *
 * Look: the page chrome uses the site's shared tokens (site.css: --li-*,
 * --mm-font, pill buttons) via CvBuilder.css; the CV sheet is CvPaper.css.
 */
import { cvSnapshot, dedupeSkills, UNSAVED_CV_MESSAGE } from "../lib/cvSkills";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import ConfirmModal from "../components/ConfirmModal";
import {
  buildCvPdf,
  cvFileBase,
  cvPdfFilename,
  cvPdfToBlob,
  emptyCvPdfContent,
  type CvPdfContent,
} from "../lib/cvPdf";
import {
  CV_STYLES,
  DEFAULT_CV_STYLE,
  getCvStyle,
  normalizeCvStyle,
  type CvStyleId,
} from "../lib/cvStyles";
import { CvPaper, StyleThumb } from "./CvPreview";
import { checkPhotoFile, PHOTO_SHAPES, shrinkPhoto } from "../lib/cvPhoto";
import { ASSIST_CLIENT_TIMEOUT_MS, latestReadyCvId, prefillBannerText } from "../lib/cvAutofill";
import paperCss from "./CvPaper.css?raw";
import "./CvBuilder.css";

type CvContent = CvPdfContent;

interface DocSummary {
  id: number;
  title: string;
  template: string;
  updatedAt: string;
}
interface DocFull extends DocSummary {
  content: CvContent | null;
  createdAt: string;
}
interface UploadedCvSummary {
  id: number;
  originalFilename: string;
  status?: string;
  createdAt?: string;
}
interface ImportResponse {
  document: DocFull;
  reused: boolean;
  importedFrom: {
    originalFilename: string;
    fieldsImported?: number;
    experienceYears?: number | null;
    usedCorrections?: boolean;
    emptyFields?: string[];
  };
}
interface AssistSuggestion {
  heading: string;
  lines: string[];
  /** "ai" = Gemini wrote it; "template" = plain tidy-up of his own points. */
  source?: "ai" | "template";
}
type Step = "style" | "details";

const ASSISTABLE: { section: string; label: string }[] = [
  { section: "summary", label: "Summary" },
  { section: "skills", label: "Skills wording" },
  { section: "experience", label: "Experience bullets" },
  { section: "projects", label: "Project descriptions" },
];

function splitLines(v: string): string[] {
  return v
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

function splitComma(v: string): string[] {
  return v
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Save a Blob as a file through a temporary link. */
function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Standalone HTML file = the preview's own markup + the paper CSS. */
function buildStandaloneHtml(title: string, sheetHtml: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
body{margin:0;padding:24px;background:#f3f0f8}
.page{max-width:794px;margin:0 auto;box-shadow:0 10px 40px rgba(0,0,0,.12)}
@page{size:A4;margin:0}
@media print{body{padding:0;background:#fff}.page{max-width:none;box-shadow:none}}
${paperCss}
</style></head><body><div class="page">${sheetHtml}</div></body></html>`;
}

export default function CvBuilder() {
  const [docs, setDocs] = useState<DocSummary[] | null>(null);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [searchParams] = useSearchParams();
  const docParam = Number(searchParams.get("doc"));
  const [content, setContent] = useState<CvContent>(emptyCvPdfContent());
  const [docTitle, setDocTitle] = useState("");
  const [template, setTemplate] = useState<CvStyleId>(DEFAULT_CV_STYLE);

  // Step 1 state: which card is selected, and whether picking a style
  // creates a NEW document (true) or restyles the open one (false).
  const [step, setStep] = useState<Step>("details");
  const [chosenStyle, setChosenStyle] = useState<CvStyleId>(DEFAULT_CV_STYLE);
  const [creatingNew, setCreatingNew] = useState(false);
  const [newTitle, setNewTitle] = useState("");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [assistSection, setAssistSection] = useState<string | null>(null);
  const [assistBullets, setAssistBullets] = useState("");
  const [assistLoading, setAssistLoading] = useState(false);
  const [suggestion, setSuggestion] = useState<AssistSuggestion | null>(null);
  const [uploadedCvs, setUploadedCvs] = useState<UploadedCvSummary[] | null>(null);
  const [importCvId, setImportCvId] = useState("");
  const [pendingDelete, setPendingDelete] = useState(false);
  // Auto-fill banner: shown after a NEW document was filled from his CV.
  const [prefill, setPrefill] = useState<{ file: string; empty: string[] } | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const assistAbort = useRef<AbortController | null>(null);

  const initialized = useRef(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  // Guide C-5: what was last loaded/saved, to warn before losing edits.
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null);

  // ---- loading ---------------------------------------------------------

  useEffect(() => {
    api<{ cvs: UploadedCvSummary[] }>("/api/v1/cvs")
      .then((data) => setUploadedCvs(data.cvs))
      // Import is optional — a failed list just hides that control.
      .catch(() => setUploadedCvs(null));
  }, []);

  const startNewCv = useCallback(() => {
    setCreatingNew(true);
    setChosenStyle(DEFAULT_CV_STYLE);
    setStep("style");
  }, []);

  /**
   * Auto-fill (2026-11-29): open a document filled from his LATEST
   * uploaded CV. The server reuses a document already filled from that CV
   * (reuse:true), so his edits are never overwritten and no copies pile
   * up. Returns false when there is no uploaded CV to use.
   */
  const autoFillFromLatestCv = useCallback(async (): Promise<boolean> => {
    try {
      const list = await api<{ cvs: UploadedCvSummary[] }>("/api/v1/cvs");
      const cvId = latestReadyCvId(list.cvs ?? []);
      if (cvId === null) return false;
      const data = await api<ImportResponse>("/api/v1/cv-builder/import-from-cv", {
        method: "POST",
        body: JSON.stringify({ cvId, reuse: true }),
      });
      setDocs((all) => {
        const rest = (all ?? []).filter((d) => d.id !== data.document.id);
        return [data.document, ...rest];
      });
      setActiveId(data.document.id);
      setStep("details");
      if (!data.reused) {
        setPrefill({ file: data.importedFrom.originalFilename, empty: data.importedFrom.emptyFields ?? [] });
      }
      return true;
    } catch {
      return false; // e.g. the CV has no readable details → normal start
    }
  }, []);

  /** First load: open ?doc=<id> at the style step, else auto-fill / newest CV. */
  const loadList = useCallback(async () => {
    try {
      const data = await api<{ documents: DocSummary[] }>("/api/v1/cv-builder");
      setDocs(data.documents);
      if (!initialized.current) {
        initialized.current = true;
        const wanted = data.documents.find((d) => d.id === docParam);
        if (searchParams.get("new") === "1") {
          // Resume page "Build a new resume": always a fresh document,
          // never the auto-filled or newest one.
          startNewCv();
        } else if (wanted) {
          setActiveId(wanted.id);
          setChosenStyle(normalizeCvStyle(wanted.template));
          setStep("style");
        } else if (!(await autoFillFromLatestCv())) {
          // No uploaded CV to fill from → old behaviour.
          if (data.documents.length > 0) setActiveId(data.documents[0].id);
          else startNewCv();
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load documents.");
    } finally {
      setLoading(false);
    }
  }, [docParam, startNewCv, autoFillFromLatestCv]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  const loadDoc = useCallback(async (id: number) => {
    setError(null);
    setSuggestion(null);
    try {
      const data = await api<{ document: DocFull }>(`/api/v1/cv-builder/${id}`);
      const loaded = { ...emptyCvPdfContent(), ...(data.document.content ?? {}) };
      const tpl = normalizeCvStyle(data.document.template);
      setDocTitle(data.document.title);
      setTemplate(tpl);
      setContent(loaded);
      setSavedSnapshot(cvSnapshot(data.document.title, tpl, loaded));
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

  const dirty = savedSnapshot !== null && cvSnapshot(docTitle, template, content) !== savedSnapshot;

  // Browser close / reload / typed URL while edits are unsaved → native prompt.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = UNSAVED_CV_MESSAGE;
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  /** Keep the "My CVs" list in sync after a save / create. */
  function upsertSummary(d: DocSummary) {
    const summary = { id: d.id, title: d.title, template: d.template, updatedAt: d.updatedAt };
    setDocs((list) => {
      const all = list ?? [];
      return all.some((x) => x.id === d.id)
        ? all.map((x) => (x.id === d.id ? summary : x))
        : [summary, ...all];
    });
  }

  // ---- step 1: style ----------------------------------------------------

  /** Confirm the selected style: create a new CV, or restyle the open one. */
  async function confirmStyle() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (creatingNew || activeId === null) {
        const data = await api<{ document: DocFull }>("/api/v1/cv-builder", {
          method: "POST",
          body: JSON.stringify({ title: newTitle.trim() || "My CV", template: chosenStyle }),
        });
        upsertSummary(data.document);
        setNewTitle("");
        setActiveId(data.document.id);
        setNotice(`${getCvStyle(chosenStyle).label} CV created — now add your details.`);
      } else {
        const data = await api<{ document: DocFull }>(`/api/v1/cv-builder/${activeId}`, {
          method: "PUT",
          body: JSON.stringify({ template: chosenStyle }),
        });
        upsertSummary(data.document);
        setTemplate(chosenStyle);
        setNotice(`Style changed to ${getCvStyle(chosenStyle).label}.`);
      }
      setCreatingNew(false);
      setStep("details");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to apply the style.");
    } finally {
      setBusy(false);
    }
  }

  function openStylePicker() {
    setCreatingNew(false);
    setChosenStyle(template);
    setStep("style");
  }

  // ---- step 2: document actions ---------------------------------------

  async function handleSave() {
    if (activeId === null) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const clean = { ...content, skills: dedupeSkills(content.skills) };
      const data = await api<{ document: DocFull }>(`/api/v1/cv-builder/${activeId}`, {
        method: "PUT",
        body: JSON.stringify({ title: docTitle, template, content: clean }),
      });
      upsertSummary(data.document);
      setContent(clean);
      setSavedSnapshot(cvSnapshot(docTitle, template, clean));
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
      upsertSummary(data.document);
      setActiveId(data.document.id);
      setNotice("Duplicated.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to duplicate.");
    }
  }

  async function performDelete() {
    if (activeId === null) return;
    try {
      await api(`/api/v1/cv-builder/${activeId}`, { method: "DELETE" });
      const rest = (docs ?? []).filter((x) => x.id !== activeId);
      setDocs(rest);
      setContent(emptyCvPdfContent());
      setNotice("Deleted.");
      if (rest.length > 0) setActiveId(rest[0].id);
      else {
        setActiveId(null);
        startNewCv();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete.");
    }
  }

  /** Import from an uploaded CV → new document → pick its style first. */
  async function handleImport() {
    const cvId = Number(importCvId);
    if (!cvId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const data = await api<{
        document: DocFull;
        importedFrom: {
          originalFilename: string;
          fieldsImported: number;
          experienceYears: number | null;
          usedCorrections: boolean;
        };
      }>("/api/v1/cv-builder/import-from-cv", {
        method: "POST",
        body: JSON.stringify({ cvId }),
      });
      upsertSummary(data.document);
      setActiveId(data.document.id);
      setImportCvId("");
      setCreatingNew(false);
      setChosenStyle(normalizeCvStyle(data.document.template));
      setStep("style");
      const imp = data.importedFrom;
      setNotice(
        `Imported ${imp.fieldsImported} detail${imp.fieldsImported === 1 ? "" : "s"} from "${imp.originalFilename}"${imp.usedCorrections ? " (your corrections)" : ""}. ` +
          (imp.experienceYears !== null
            ? `${imp.experienceYears} year${imp.experienceYears === 1 ? "" : "s"} of experience noted in the headline — add each role under Experience. `
            : "Add your roles under Experience. ") +
          "Pick a style, then review everything before saving."
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to import CV.");
    } finally {
      setBusy(false);
    }
  }

  // ---- AI assist (honest: 503 message shown as-is, never faked) --------

  async function handleAssist(section: string) {
    const bullets = splitLines(assistBullets);
    if (bullets.length === 0) {
      setError("Write at least one key point (one per line) for the AI to work with.");
      return;
    }
    setAssistLoading(true);
    setError(null);
    setSuggestion(null);
    const abort = new AbortController();
    assistAbort.current = abort;
    try {
      const data = await api<{ suggestion: AssistSuggestion }>(
        "/api/v1/cv-builder/assist",
        {
          method: "POST",
          signal: abort.signal,
          body: JSON.stringify({
            section,
            userBullets: bullets,
            targetRole: content.targetRole || undefined,
          }),
        },
        // The server answers within ~12 s (fast model, then simple wording).
        { timeoutMs: ASSIST_CLIENT_TIMEOUT_MS }
      );
      setSuggestion(data.suggestion);
    } catch (e) {
      if (abort.signal.aborted) setNotice("Stopped. Your points are still here.");
      else setError(e instanceof Error ? e.message : "AI assist failed. Try again.");
    } finally {
      assistAbort.current = null;
      setAssistLoading(false);
    }
  }

  function cancelAssist() {
    assistAbort.current?.abort();
  }

  // ---- photo -------------------------------------------------------------

  async function pickPhoto(file: File | undefined) {
    setPhotoError(null);
    if (!file) return;
    const problem = checkPhotoFile(file);
    if (problem) {
      setPhotoError(problem);
      return;
    }
    try {
      const photo = await shrinkPhoto(file);
      setContent((c) => ({ ...c, photo, photoShape: c.photoShape ?? "circle" }));
    } catch (e) {
      setPhotoError(e instanceof Error ? e.message : "This photo could not be used.");
    }
  }

  function applySuggestion(section: string) {
    if (!suggestion) return;
    const text = suggestion.lines.join("\n");
    if (section === "summary") set("summary", text);
    else if (section === "skills") set("skills", dedupeSkills([...content.skills, ...suggestion.lines]));
    else if (section === "experience")
      set("experience", [...content.experience, { title: "", company: "", years: "", details: text }]);
    else if (section === "projects")
      set("projects", [...content.projects, { name: suggestion.heading || "Project", description: text }]);
    setSuggestion(null);
    setAssistBullets("");
    setNotice("Suggestion applied — review and edit it before saving.");
  }

  // ---- step 3: downloads -------------------------------------------------

  /** Real text PDF in the chosen style (selectable text, A4). */
  function downloadPdf() {
    saveBlob(cvPdfToBlob(buildCvPdf(content, template)), cvPdfFilename(content, docTitle));
  }

  /** HTML file made from the live preview markup, so it matches exactly. */
  function downloadHtml() {
    const sheet = sheetRef.current?.innerHTML ?? "";
    const html = buildStandaloneHtml(content.fullName || docTitle || "CV", sheet);
    saveBlob(new Blob([html], { type: "text/html" }), `${cvFileBase(content, docTitle)}.html`);
  }

  // ---- render ------------------------------------------------------------

  if (loading) {
    return <p className="cvb mm-note">Loading CV builder…</p>;
  }

  const hasDocs = (docs ?? []).length > 0;

  return (
    <div className="cvb">
      {/* Paper CSS is injected once here and embedded in the HTML download. */}
      <style>{paperCss}</style>
      <ConfirmModal
        open={pendingDelete}
        title="Delete this CV?"
        message={`Delete "${docTitle}"? This cannot be undone.`}
        confirmLabel="Delete"
        onConfirm={() => {
          setPendingDelete(false);
          void performDelete();
        }}
        onCancel={() => setPendingDelete(false)}
      />

      <header className="cvb-top">
        <div>
          <p className="mm-kicker">CV Builder</p>
          <h1 className="cvb-title">A professional CV in minutes</h1>
          <p className="cvb-lead">
            Pick a style, add your details, download a real PDF. AI only
            rephrases <em>your</em> facts — it never invents degrees,
            employers or skills.
          </p>
        </div>
        <ol className="cvb-steps" aria-label="Steps">
          <li className={step === "style" ? "is-on" : ""}>
            <b>1</b>Style
          </li>
          <li className={step === "details" ? "is-on" : ""}>
            <b>2</b>Details
          </li>
          <li>
            <b>3</b>Download
          </li>
        </ol>
      </header>

      {error && (
        <div className="mm-alert mm-alert-error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="mm-alert mm-alert-ok" role="status">
          {notice}
        </div>
      )}

      {prefill && step === "details" && (
        <div className="cvb-prefill" role="status">
          <div>
            <strong>Filled from your CV — check and edit.</strong>
            <span className="cvb-prefill-sub">{prefillBannerText(prefill.file, prefill.empty)}</span>
          </div>
          <div className="cvb-row">
            <button type="button" className="li-chip" onClick={() => { setPrefill(null); openStylePicker(); }}>
              Choose a design
            </button>
            <button
              type="button"
              className="li-chip"
              onClick={() => {
                setPrefill(null);
                startNewCv();
              }}
            >
              Start blank
            </button>
          </div>
        </div>
      )}

      {/* My CVs + new + import */}
      <div className="cvb-docbar">
        {hasDocs && (
          <>
            <span className="cvb-docbar-label">My CVs</span>
            <select
              className="mm-input"
              value={activeId ?? ""}
              onChange={(e) => {
                if (dirty && !window.confirm(UNSAVED_CV_MESSAGE)) return;
                setActiveId(Number(e.target.value));
                setCreatingNew(false);
                setStep("details");
              }}
              aria-label="Open a saved CV"
            >
              {(docs ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title} · {getCvStyle(d.template).label}
                </option>
              ))}
            </select>
          </>
        )}
        <button type="button" className="li-chip" onClick={startNewCv}>
          + New CV
        </button>
        <span className="cvb-docbar-sep" />
        {uploadedCvs && uploadedCvs.length > 0 ? (
          <>
            <select
              className="mm-input"
              value={importCvId}
              onChange={(e) => setImportCvId(e.target.value)}
              aria-label="Uploaded CV to import"
            >
              <option value="">Import from an uploaded CV…</option>
              {uploadedCvs.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.originalFilename}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="li-chip"
              onClick={handleImport}
              disabled={!importCvId || busy}
            >
              Import
            </button>
          </>
        ) : (
          <span className="cvb-docbar-label">
            Upload a CV on the{" "}
            <Link to="/live-interview" className="mm-text-link">
              interview page
            </Link>{" "}
            to import it here.
          </span>
        )}
      </div>

      {step === "style" ? (
        /* ---- Step 1: choose a style ---- */
        <section aria-labelledby="cvb-style-h">
          <div className="cvb-picker-head">
            <div>
              <h2 id="cvb-style-h" className="cvb-h2">
                Choose a CV style
              </h2>
              <p className="cvb-sub">
                You can change it any time — your details stay the same.
              </p>
            </div>
          </div>
          <div className="cvb-styles" role="radiogroup" aria-label="CV style">
            {CV_STYLES.map((s) => (
              <button
                key={s.id}
                type="button"
                role="radio"
                aria-checked={chosenStyle === s.id}
                className={`cvb-style${chosenStyle === s.id ? " is-on" : ""}`}
                onClick={() => setChosenStyle(s.id)}
              >
                <StyleThumb style={s.id} />
                <span className="cvb-style-name">
                  {s.label}
                  <span className="cvb-style-tick" aria-hidden="true">
                    {chosenStyle === s.id && (
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M5 12l5 5 9-10" />
                      </svg>
                    )}
                  </span>
                </span>
                <span className="cvb-style-blurb">{s.blurb}</span>
              </button>
            ))}
          </div>
          <div className="cvb-picker-foot">
            {(creatingNew || activeId === null) && (
              <div className="mm-field">
                <label className="mm-label" htmlFor="cvb-new-title">
                  CV name (only you see this)
                </label>
                <input
                  id="cvb-new-title"
                  className="mm-input"
                  placeholder="My CV"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                />
              </div>
            )}
            <button type="button" className="mm-pill-sm" onClick={confirmStyle} disabled={busy}>
              {busy ? "Please wait…" : `Continue with ${getCvStyle(chosenStyle).label}`}
            </button>
            {activeId !== null && (
              <button type="button" className="li-chip" onClick={() => { setCreatingNew(false); setStep("details"); }}>
                Cancel
              </button>
            )}
          </div>
        </section>
      ) : activeId === null ? (
        <p className="cvb-empty">Open a saved CV above, or start a new one.</p>
      ) : (
        /* ---- Step 2: details + live preview ---- */
        <>
          <div className="cvb-toolbar">
            <input
              className="mm-input"
              value={docTitle}
              onChange={(e) => setDocTitle(e.target.value)}
              aria-label="CV name"
            />
            <div className="cvb-row">
              <button type="button" className="li-chip" onClick={handleDuplicate}>
                Duplicate
              </button>
              <button type="button" className="li-chip cvb-danger" onClick={() => setPendingDelete(true)}>
                Delete
              </button>
              <button type="button" className="mm-pill-sm" onClick={handleSave} disabled={saving}>
                {saving ? "Saving…" : dirty ? "Save draft •" : "Save draft"}
              </button>
              {dirty && <span className="cvb-unsaved" role="status">Unsaved changes</span>}
            </div>
          </div>

          <div className="cvb-work">
            <div className="cvb-form">
              <Panel title="Personal details">
                <Field label="Full name" value={content.fullName} onChange={(v) => set("fullName", v)} />
                <div className="cvb-grid2">
                  <Field label="Email" value={content.email} onChange={(v) => set("email", v)} />
                  <Field label="Phone" value={content.phone} onChange={(v) => set("phone", v)} />
                </div>
                <Field
                  label="City / address"
                  value={content.address ?? ""}
                  onChange={(v) => set("address", v)}
                  placeholder="e.g. Bahawalpur, Pakistan"
                />
                <Field
                  label="Professional headline"
                  value={content.headline}
                  onChange={(v) => set("headline", v)}
                  placeholder="e.g. Junior Full-Stack Developer"
                />
                <Field
                  label="Target role"
                  value={content.targetRole}
                  onChange={(v) => set("targetRole", v)}
                  placeholder="e.g. Frontend Developer"
                />
              </Panel>

              <Panel title="Photo" note="Optional · JPG or PNG, max 5 MB">
                <div className="cvb-photo-row">
                  {content.photo ? (
                    <img
                      className={`cvb-photo-thumb cvp-photo--${content.photoShape ?? "square"}`}
                      src={content.photo}
                      alt="Your CV photo"
                    />
                  ) : (
                    <span className="cvb-photo-empty" aria-hidden="true">No photo</span>
                  )}
                  <div className="cvb-photo-actions">
                    <label className="mm-pill-sm cvb-photo-pick">
                      {content.photo ? "Change photo" : "Add photo"}
                      <input
                        type="file"
                        accept="image/jpeg,image/png"
                        className="cvb-visually-hidden"
                        onChange={(e) => {
                          void pickPhoto(e.target.files?.[0]);
                          e.target.value = "";
                        }}
                      />
                    </label>
                    {content.photo && (
                      <button type="button" className="li-chip cvb-danger" onClick={() => set("photo", "")}>
                        Remove photo
                      </button>
                    )}
                  </div>
                </div>
                {content.photo && (
                  <div className="cvb-row" role="radiogroup" aria-label="Photo shape" style={{ marginTop: 12 }}>
                    {PHOTO_SHAPES.map((sh) => (
                      <button
                        key={sh.id}
                        type="button"
                        role="radio"
                        aria-checked={(content.photoShape ?? "square") === sh.id}
                        className={`li-chip${(content.photoShape ?? "square") === sh.id ? " is-on" : ""}`}
                        onClick={() => set("photoShape", sh.id)}
                      >
                        {sh.label}
                      </button>
                    ))}
                  </div>
                )}
                {content.photo && !getCvStyle(template).supportsPhoto && (
                  <p className="cvb-sub" style={{ marginBottom: 0 }}>
                    The Classic style has no photo (safest for ATS). Pick Modern, Minimal or Executive to show it.
                  </p>
                )}
                {photoError && (
                  <p className="cvb-photo-error" role="alert">
                    {photoError}
                  </p>
                )}
              </Panel>

              <Panel title="Summary">
                <Field
                  label="2–4 sentences about you"
                  value={content.summary}
                  onChange={(v) => set("summary", v)}
                  multiline
                />
              </Panel>

              <Panel title="AI writing help" note="Needs a configured AI provider">
                <p className="cvb-sub" style={{ marginTop: 0, marginBottom: 12 }}>
                  Pick a section and list your own key points — the AI only
                  rephrases them. Everything stays editable.
                </p>
                <div className="cvb-row">
                  {ASSISTABLE.map((a) => (
                    <button
                      key={a.section}
                      type="button"
                      className={`li-chip${assistSection === a.section ? " is-on" : ""}`}
                      onClick={() => {
                        setAssistSection(a.section);
                        setSuggestion(null);
                      }}
                    >
                      {a.label}
                    </button>
                  ))}
                </div>
                {assistSection && (
                  <div style={{ marginTop: 12 }}>
                    <textarea
                      className="mm-input"
                      value={assistBullets}
                      onChange={(e) => setAssistBullets(e.target.value)}
                      placeholder={"Your key points, one per line:\nBuilt a todo app in React\n6-month web dev course"}
                      aria-label="Key points for AI assist"
                    />
                    <div className="cvb-row" style={{ marginTop: 10 }}>
                      <button
                        type="button"
                        className="mm-pill-sm"
                        onClick={() => handleAssist(assistSection)}
                        disabled={assistLoading}
                        aria-busy={assistLoading}
                      >
                        {assistLoading ? (
                          <>
                            <span className="cvb-spinner" aria-hidden="true" /> Writing…
                          </>
                        ) : (
                          "Get AI suggestion"
                        )}
                      </button>
                      {assistLoading && (
                        <button type="button" className="li-chip" onClick={cancelAssist}>
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>
                )}
                {suggestion && assistSection && (
                  <div className="cvb-assist">
                    <strong>{suggestion.heading}</strong>
                    {suggestion.source === "template" && (
                      <span className="cvb-panel-note"> · simple wording (AI was slow or off)</span>
                    )}
                    <ul>
                      {suggestion.lines.map((l, i) => (
                        <li key={i}>{l}</li>
                      ))}
                    </ul>
                    <div className="cvb-row">
                      <button type="button" className="mm-pill-sm" onClick={() => applySuggestion(assistSection)}>
                        Use this
                      </button>
                      <button type="button" className="li-chip" onClick={() => setSuggestion(null)}>
                        Dismiss
                      </button>
                    </div>
                  </div>
                )}
              </Panel>

              <ListEditor
                title="Experience"
                note="Optional — leave empty if you are a fresher"
                items={content.experience}
                onChange={(v) => set("experience", v)}
                fields={[
                  { key: "title", label: "Job title" },
                  { key: "company", label: "Company" },
                  { key: "years", label: "Years" },
                  { key: "details", label: "What you did (one point per line)", multiline: true },
                ]}
                empty={{ title: "", company: "", years: "", details: "" }}
              />
              <ListEditor
                title="Projects"
                items={content.projects}
                onChange={(v) => set("projects", v)}
                fields={[
                  { key: "name", label: "Project name" },
                  { key: "description", label: "Description (one point per line)", multiline: true },
                ]}
                empty={{ name: "", description: "" }}
              />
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

              <Panel title="Skills, certifications & languages" note="Comma separated">
                <ListField label="Skills" value={content.skills} onChange={(v) => set("skills", v)} placeholder="React, Python, SQL" />
                <ListField label="Certifications" value={content.certifications} onChange={(v) => set("certifications", v)} />
                <ListField label="Languages" value={content.languages} onChange={(v) => set("languages", v)} placeholder="English, Urdu" />
              </Panel>
            </div>

            <aside className="cvb-preview" aria-label="Live preview">
              <div className="cvb-preview-head">
                <span>
                  Live preview · <strong>{getCvStyle(template).label}</strong>
                </span>
                <button type="button" className="li-chip" onClick={openStylePicker}>
                  Change style
                </button>
              </div>
              <div className="cvb-sheet" ref={sheetRef}>
                <CvPaper content={content} style={template} />
              </div>
              <div className="cvb-row" style={{ marginTop: 14 }}>
                <button type="button" className="mm-pill-sm" onClick={downloadPdf}>
                  Download PDF
                </button>
                <button type="button" className="li-chip" onClick={downloadHtml}>
                  HTML
                </button>
                <button type="button" className="li-chip" onClick={() => window.print()}>
                  Print
                </button>
              </div>
            </aside>
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Small form building blocks
// ---------------------------------------------------------------------------

function Panel({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="cvb-panel">
      <div className="cvb-panel-head">
        <h2>{title}</h2>
        {note && <span className="cvb-panel-note">{note}</span>}
      </div>
      {children}
    </section>
  );
}

/** Labelled input or textarea using the site's .mm-input look. */
function Field({
  label,
  value,
  onChange,
  placeholder,
  multiline = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  multiline?: boolean;
}) {
  return (
    <label className="mm-field" style={{ display: "block" }}>
      <span className="mm-label">{label}</span>
      {multiline ? (
        <textarea className="mm-input" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input className="mm-input" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      )}
    </label>
  );
}

/**
 * Comma-separated list field. Keeps the raw text while typing (so a
 * trailing comma or space is not eaten) and stores the parsed list.
 */
function ListField({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string[];
  onChange: (v: string[]) => void;
  placeholder?: string;
}) {
  const [text, setText] = useState(value.join(", "));
  // Re-sync when the list changes from outside (load / AI suggestion).
  useEffect(() => {
    setText((t) => (splitComma(t).join("|") === value.join("|") ? t : value.join(", ")));
  }, [value]);
  return (
    <Field
      label={label}
      value={text}
      placeholder={placeholder}
      onChange={(v) => {
        setText(v);
        onChange(splitComma(v));
      }}
    />
  );
}

/** Repeating entries (experience / projects / education) with add/remove. */
function ListEditor<T extends Record<string, string>>({
  title,
  note,
  items,
  onChange,
  fields,
  empty,
}: {
  title: string;
  note?: string;
  items: T[];
  onChange: (v: T[]) => void;
  fields: { key: keyof T & string; label: string; multiline?: boolean }[];
  empty: T;
}) {
  function update(i: number, key: keyof T & string, value: string) {
    onChange(items.map((it, j) => (j === i ? { ...it, [key]: value } : it)));
  }
  return (
    <Panel title={title} note={note}>
      {items.map((item, i) => (
        <div key={i} className="cvb-entry">
          <div className="cvb-grid2">
            {fields
              .filter((f) => !f.multiline)
              .map((f) => (
                <Field key={f.key} label={f.label} value={item[f.key]} onChange={(v) => update(i, f.key, v)} />
              ))}
          </div>
          {fields
            .filter((f) => f.multiline)
            .map((f) => (
              <Field key={f.key} label={f.label} value={item[f.key]} onChange={(v) => update(i, f.key, v)} multiline />
            ))}
          <div className="cvb-entry-foot">
            <button type="button" className="cvb-link-btn" onClick={() => onChange(items.filter((_, j) => j !== i))}>
              Remove
            </button>
          </div>
        </div>
      ))}
      <button type="button" className="li-chip" onClick={() => onChange([...items, { ...empty }])}>
        + Add {title.toLowerCase()}
      </button>
    </Panel>
  );
}
