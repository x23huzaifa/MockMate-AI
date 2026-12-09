/**
 * CV paper preview + style thumbnails for the CV Builder.
 *
 * <CvPaper> renders the CV as a white A4 sheet in the chosen style. Its
 * look comes only from CvPaper.css (class `cvp--<style>`), and the colours
 * come from cvStyles.ts as CSS variables — the same values the PDF uses.
 * The HTML download reuses this exact markup + CSS, so preview, HTML and
 * PDF match.
 *
 * <StyleThumb> is a tiny CSS-only drawing of each layout for the style
 * picker cards (no images, works offline).
 */
import type { CSSProperties } from "react";
import { cvHeadline, detailLines, showsPhoto, type CvPdfContent } from "../lib/cvPdf";
import {
  contactParts,
  getCvStyle,
  joinNonEmpty,
  sectionLayout,
  SECTION_TITLES,
  type CvSectionKey,
  type CvStyleId,
} from "../lib/cvStyles";

/** Colours handed to CvPaper.css as CSS variables. */
function styleVars(style: CvStyleId): CSSProperties {
  const st = getCvStyle(style);
  return { "--cvp-primary": st.primary, "--cvp-accent": st.accent } as CSSProperties;
}

/** Several lines → bullet list; one line → paragraph (same rule as PDF). */
function Details({ text }: { text: string }) {
  const lines = detailLines(text);
  if (lines.length === 0) return null;
  if (lines.length === 1) return <p className="cvp-text">{lines[0]}</p>;
  return (
    <ul className="cvp-bullets">
      {lines.map((l, i) => (
        <li key={i}>{l}</li>
      ))}
    </ul>
  );
}

/** Bold entry title with the date on the right. */
function EntryTop({ title, date }: { title: string; date: string }) {
  if (!title.trim() && !date.trim()) return null;
  return (
    <div className="cvp-entry-top">
      <strong>{title}</strong>
      {date.trim() && <span className="cvp-date">{date}</span>}
    </div>
  );
}

/** One section's content; `compact` = one item per line (Modern sidebar). */
function SectionBody({
  k,
  c,
  compact,
}: {
  k: CvSectionKey;
  c: CvPdfContent;
  compact: boolean;
}) {
  switch (k) {
    case "summary":
      return <p className="cvp-text">{c.summary}</p>;
    case "skills":
    case "certifications":
    case "languages":
      return (
        <ul className={compact ? "cvp-stack" : "cvp-inline"}>
          {c[k].map((item, i) => (
            <li key={i}>{item}</li>
          ))}
        </ul>
      );
    case "experience":
      return (
        <>
          {c.experience.map((e, i) => (
            <div className="cvp-entry" key={i}>
              <EntryTop title={joinNonEmpty([e.title, e.company], " — ")} date={e.years} />
              <Details text={e.details} />
            </div>
          ))}
        </>
      );
    case "projects":
      return (
        <>
          {c.projects.map((p, i) => (
            <div className="cvp-entry" key={i}>
              <EntryTop title={p.name} date="" />
              <Details text={p.description} />
            </div>
          ))}
        </>
      );
    case "education":
      return (
        <>
          {c.education.map((e, i) => (
            <div className="cvp-entry" key={i}>
              <EntryTop title={e.school} date={e.years} />
              {e.degree.trim() && <p className="cvp-muted">{e.degree}</p>}
            </div>
          ))}
        </>
      );
  }
}

function Section({ k, c, compact = false }: { k: CvSectionKey; c: CvPdfContent; compact?: boolean }) {
  return (
    <section className="cvp-sec">
      <h2 className="cvp-h">{SECTION_TITLES[k]}</h2>
      <div className="cvp-sec-body">
        <SectionBody k={k} c={c} compact={compact} />
      </div>
    </section>
  );
}

/** The photo, cut to the chosen shape (square / rounded / circle). */
function Photo({ c, style }: { c: CvPdfContent; style: CvStyleId }) {
  if (!showsPhoto(c, getCvStyle(style))) return null;
  return <img className={`cvp-photo cvp-photo--${c.photoShape ?? "square"}`} src={c.photo} alt="" />;
}

/** Name, headline and contact line (Modern puts them in the sidebar). */
function Header({ c, style }: { c: CvPdfContent; style: CvStyleId }) {
  const headline = cvHeadline(c);
  const contact = contactParts(c);
  return (
    <header className={`cvp-head${showsPhoto(c, getCvStyle(style)) ? " has-photo" : ""}`}>
      <Photo c={c} style={style} />
      <h1 className="cvp-name">{c.fullName.trim() || "Your Name"}</h1>
      {headline && <p className="cvp-headline">{headline}</p>}
      {contact.length > 0 && style !== "modern" && (
        <ul className="cvp-contact">
          {contact.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
    </header>
  );
}

/** The CV sheet itself. `.cvp-frame` makes sizes scale with its width. */
export function CvPaper({ content, style }: { content: CvPdfContent; style: CvStyleId }) {
  const layout = sectionLayout(content, style);
  const contact = contactParts(content);
  return (
    <div className="cvp-frame">
      <article className={`cvp cvp--${style}`} style={styleVars(style)}>
        {style === "modern" ? (
          <>
            <aside className="cvp-side">
              <Header c={content} style={style} />
              {contact.length > 0 && (
                <section className="cvp-sec">
                  <h2 className="cvp-h">Contact</h2>
                  <ul className="cvp-stack cvp-contact-stack">
                    {contact.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                </section>
              )}
              {layout.sidebar.map((k) => (
                <Section key={k} k={k} c={content} compact />
              ))}
            </aside>
            <div className="cvp-main">
              {layout.main.map((k) => (
                <Section key={k} k={k} c={content} />
              ))}
            </div>
          </>
        ) : (
          <>
            <Header c={content} style={style} />
            <div className="cvp-main">
              {layout.main.map((k) => (
                <Section key={k} k={k} c={content} />
              ))}
            </div>
          </>
        )}
      </article>
    </div>
  );
}

/**
 * Mini drawing of a layout for the picker: bars stand for the name and
 * headings, striped blocks stand for text lines (pure CSS in CvBuilder.css).
 */
export function StyleThumb({ style }: { style: CvStyleId }) {
  const block = (
    <div className="cvt-block">
      <i className="cvt-h" />
      <i className="cvt-lines" />
    </div>
  );
  return (
    <div className={`cvt cvt--${style}`} style={styleVars(style)} aria-hidden="true">
      <div className="cvt-head">
        <i className="cvt-name" />
        <i className="cvt-sub" />
      </div>
      {style === "modern" && <div className="cvt-side" />}
      <div className="cvt-body">
        {block}
        {block}
        {block}
      </div>
    </div>
  );
}
