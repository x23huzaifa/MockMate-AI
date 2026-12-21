/**
 * Resume page (/resume, 2026-12-20).
 *
 * Reference Resume layout adapted to MockMate: two option cards —
 * upload an existing resume (PDF/DOCX) or build a new one with
 * MockMate's own CV Builder — and below, "Your resumes": every
 * uploaded and built resume in one collection, real data only.
 * No Import from LinkedIn (user's decision). Uploads save through
 * the existing CV API and appear in the collection straight away.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { importToCvBuilder, uploadCv } from "../lib/liveInterviewApi";
import ConfirmModal from "../components/ConfirmModal";
import { fmtDate } from "../components/DashboardRows";
import type { BuilderCv, UploadedCv } from "../components/DashboardRows";
import SaveNotice from "../components/SaveNotice";
import "./Profile.css";
import "./AppPages.css";

interface ResumeData {
  uploadedCvs: UploadedCv[];
  builderCvs: BuilderCv[];
}

type ResumeItem =
  | { kind: "uploaded"; date: string | null; cv: UploadedCv }
  | { kind: "built"; date: string | null; cv: BuilderCv };

export default function Resume() {
  const navigate = useNavigate();
  const fileRef = useRef<HTMLInputElement>(null);
  const [data, setData] = useState<ResumeData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<{
    title: string;
    message: string;
    action: () => Promise<void>;
  } | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api<ResumeData>("/api/v1/profile"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load your resumes.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(key: string, action: () => Promise<void>, ok?: string) {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      await action();
      if (ok) setNotice(ok);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    setProgress(0);
    await run(
      "upload",
      async () => {
        const uploaded = await uploadCv(file, setProgress);
        await load();
        if (uploaded.status === "failed") {
          throw new Error(
            uploaded.errorMessage ??
              "This file could not be read. Try the DOCX version, or build a resume instead."
          );
        }
      },
      "Resume uploaded. It is now in Your resumes below."
    );
    setProgress(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  const items: ResumeItem[] = data
    ? [
        ...data.uploadedCvs.map(
          (cv): ResumeItem => ({ kind: "uploaded", date: cv.createdAt, cv })
        ),
        ...data.builderCvs.map(
          (cv): ResumeItem => ({ kind: "built", date: cv.updatedAt ?? cv.createdAt, cv })
        ),
      ].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))
    : [];

  return (
    <div className="mm-profile">
      <div className="mm-dash-home">
        <div className="mm-page-head">
          <h1>Resume</h1>
          <p>
            Upload the resume you already have, or build a new one with the CV Builder.
            Everything you upload or build is collected under Your resumes.
          </p>
        </div>

        {error && (
          <div role="alert" className="mm-alert mm-alert-error">
            {error}
          </div>
        )}
        {notice && <SaveNotice message={notice} onDismiss={() => setNotice(null)} />}

        <div className="mm-resume-options">
          <article className="mm-resume-option">
            <span className="mm-dash-card-eyebrow">Already have one?</span>
            <h2>Upload your resume</h2>
            <p>
              PDF or Word (DOCX). MockMate reads it, uses it in your interviews, and saves it
              in Your resumes. You can also open it in the CV Builder to edit it.
            </p>
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              hidden
              onChange={(e) => void onFile(e.target.files?.[0])}
            />
            <button
              type="button"
              className="mm-dash-open-btn is-primary"
              disabled={busy !== null}
              onClick={() => fileRef.current?.click()}
            >
              {busy === "upload" ? "Uploading…" : "Upload resume"}
            </button>
            {progress !== null && (
              <div className="mm-upload-progress" aria-label={`Upload ${progress} percent`}>
                <i style={{ width: `${progress}%` }} />
              </div>
            )}
          </article>

          <article className="mm-resume-option">
            <span className="mm-dash-card-eyebrow">Start fresh</span>
            <h2>Build a new resume</h2>
            <p>
              Use MockMate's CV Builder: pick a style, add your details, and download a clean
              resume. Saved drafts stay in Your resumes so you can edit them again.
            </p>
            <Link className="mm-dash-open-btn" to="/cv-builder?new=1">
              Open CV Builder
            </Link>
          </article>
        </div>

        <section className="mm-dash-card" aria-label="Your resumes">
          <div className="mm-dash-card-head">
            <h2>Your resumes</h2>
            <span className="mm-profile-muted">
              {data ? `${items.length} saved` : ""}
            </span>
          </div>
          {!data ? (
            <p className="mm-profile-muted" style={{ marginTop: 16 }}>
              Loading your resumes…
            </p>
          ) : items.length === 0 ? (
            <div className="mm-dash-empty">
              <strong>No resumes yet</strong>
              <p>Upload a resume above, or build your first one with the CV Builder.</p>
              <Link className="mm-dash-text-link" to="/cv-builder?new=1">
                Build a resume →
              </Link>
            </div>
          ) : (
            <ul className="mm-profile-list" style={{ marginTop: 18 }}>
              {items.map((item) =>
                item.kind === "uploaded" ? (
                  <li className="mm-profile-row" key={`uploaded-${item.cv.id}`}>
                    <div className="mm-profile-row-main">
                      <strong>
                        {item.cv.filename}{" "}
                        <span className="mm-profile-badge">Uploaded</span>{" "}
                        {item.cv.isDefault && (
                          <span className="mm-profile-badge">Default</span>
                        )}
                      </strong>
                      <span>
                        Uploaded {fmtDate(item.cv.createdAt)} · {item.cv.status} ·{" "}
                        {Math.max(1, Math.round(item.cv.fileSize / 1024))} KB
                        {item.cv.skills.length > 0
                          ? ` · Skills: ${item.cv.skills.slice(0, 6).join(", ")}`
                          : ""}
                      </span>
                    </div>
                    <div className="mm-profile-row-actions">
                      <a
                        className="mm-profile-small-btn"
                        href={`/api/v1/cvs/${item.cv.id}/download`}
                      >
                        Download
                      </a>
                      {!item.cv.isDefault && item.cv.status === "ready" && (
                        <button
                          type="button"
                          className="mm-profile-small-btn"
                          disabled={busy !== null}
                          onClick={() =>
                            void run(
                              `default-${item.cv.id}`,
                              async () => {
                                await api("/api/v1/profile/default-cv", {
                                  method: "PATCH",
                                  body: JSON.stringify({ cvId: item.cv.id }),
                                });
                                await load();
                              },
                              "Default resume updated."
                            )
                          }
                        >
                          Make Default
                        </button>
                      )}
                      <button
                        type="button"
                        className="mm-profile-small-btn"
                        disabled={busy !== null}
                        onClick={() =>
                          void run(`edit-${item.cv.id}`, async () => {
                            const docId = await importToCvBuilder(item.cv.id);
                            navigate(`/cv-builder?doc=${docId}`);
                          })
                        }
                      >
                        Edit in CV Builder
                      </button>
                      <button
                        type="button"
                        className="mm-profile-small-btn is-danger"
                        disabled={busy !== null}
                        onClick={() =>
                          setConfirm({
                            title: "Delete this resume?",
                            message: `"${item.cv.filename}" will be deleted from your account. This cannot be undone.`,
                            action: () =>
                              run(
                                `del-cv-${item.cv.id}`,
                                async () => {
                                  await api(`/api/v1/cvs/${item.cv.id}`, {
                                    method: "DELETE",
                                  });
                                  await load();
                                },
                                "Resume deleted."
                              ),
                          })
                        }
                      >
                        Delete
                      </button>
                    </div>
                  </li>
                ) : (
                  <li className="mm-profile-row" key={`built-${item.cv.id}`}>
                    <div className="mm-profile-row-main">
                      <strong>
                        {item.cv.title} <span className="mm-profile-badge">Built</span>
                      </strong>
                      <span>
                        {item.cv.template} template
                        {item.cv.targetRole ? ` · ${item.cv.targetRole}` : ""} · Updated{" "}
                        {fmtDate(item.cv.updatedAt)}
                      </span>
                    </div>
                    <div className="mm-profile-row-actions">
                      <Link
                        className="mm-profile-small-btn"
                        to={`/cv-builder?doc=${item.cv.id}`}
                      >
                        Open / Edit / Download
                      </Link>
                      <button
                        type="button"
                        className="mm-profile-small-btn is-danger"
                        disabled={busy !== null}
                        onClick={() =>
                          setConfirm({
                            title: "Delete this resume?",
                            message: `"${item.cv.title}" will be deleted from your account. This cannot be undone.`,
                            action: () =>
                              run(
                                `del-doc-${item.cv.id}`,
                                async () => {
                                  await api(`/api/v1/cv-builder/${item.cv.id}`, {
                                    method: "DELETE",
                                  });
                                  await load();
                                },
                                "Resume deleted."
                              ),
                          })
                        }
                      >
                        Delete
                      </button>
                    </div>
                  </li>
                )
              )}
            </ul>
          )}
        </section>
      </div>

      <ConfirmModal
        open={confirm !== null}
        title={confirm?.title ?? ""}
        message={confirm?.message ?? ""}
        confirmLabel="Yes, delete"
        cancelLabel="Cancel"
        onConfirm={() => {
          const action = confirm?.action;
          setConfirm(null);
          if (action) void action();
        }}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}
