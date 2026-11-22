/**
 * Simple PDF text fallback (fix 2026-11-22).
 *
 * pdf-parse bundles an old pdf.js that throws "bad XRef entry" on some
 * valid PDFs (for example PDFs made by ReportLab). When that happens this
 * fallback reads the page content streams directly — using only Node's
 * built-in zlib — and collects the text drawn by the Tj / TJ / ' / "
 * operators. It covers simple CVs with standard fonts. PDFs that use
 * hex/CID-encoded fonts or scanned images give an empty string, and the
 * upload then shows the usual "could not read — try the DOCX" message.
 */
import { inflateSync } from "node:zlib";

/** ASCII85 decode (PDF /ASCII85Decode filter). */
function ascii85(input: Buffer): Buffer {
  const s = input.toString("latin1").replace(/\s+/g, "").replace(/^<~/, "").replace(/~>.*$/, "");
  const out: number[] = [];
  let group: number[] = [];
  const flush = (n: number) => {
    let v = 0;
    for (let i = 0; i < 5; i++) v = v * 85 + (group[i] ?? 84);
    const bytes = [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
    out.push(...bytes.slice(0, n));
    group = [];
  };
  for (const ch of s) {
    if (ch === "z" && group.length === 0) {
      out.push(0, 0, 0, 0);
      continue;
    }
    const c = ch.charCodeAt(0) - 33;
    if (c < 0 || c > 84) continue;
    group.push(c);
    if (group.length === 5) flush(4);
  }
  if (group.length > 1) flush(group.length - 1);
  return Buffer.from(out);
}

/** Decode one stream according to its /Filter list; null if unsupported. */
function decodeStream(dict: string, data: Buffer): Buffer | null {
  const filters = (dict.match(/\/Filter\s*(\[[^\]]*\]|\/\w+)/)?.[1] ?? "").match(/\/\w+/g) ?? [];
  let buf = data;
  for (const f of filters) {
    if (f === "/ASCII85Decode" || f === "/A85") buf = ascii85(buf);
    else if (f === "/FlateDecode" || f === "/Fl") {
      try {
        buf = inflateSync(buf);
      } catch {
        return null;
      }
    } else return null;
  }
  return buf;
}

/** Read a PDF literal string starting after "(" — handles escapes and nesting. */
function readLiteral(s: string, start: number): { text: string; end: number } {
  let depth = 1;
  let out = "";
  let i = start;
  while (i < s.length && depth > 0) {
    const ch = s[i];
    if (ch === "\\") {
      const n = s[i + 1];
      const map: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "", f: "", "(": "(", ")": ")", "\\": "\\" };
      if (n !== undefined && n in map) {
        out += map[n];
        i += 2;
      } else if (n !== undefined && /[0-7]/.test(n)) {
        const oct = /^[0-7]{1,3}/.exec(s.slice(i + 1))![0];
        out += String.fromCharCode(parseInt(oct, 8));
        i += 1 + oct.length;
      } else i += 2;
      continue;
    }
    if (ch === "(") depth++;
    if (ch === ")") {
      depth--;
      if (depth === 0) break;
    }
    out += ch;
    i++;
  }
  return { text: out, end: i + 1 };
}

/** Text from one content stream: literal strings, one line per BT/Td move. */
function textFromContent(content: string): string {
  if (!/\b(Tj|TJ)\b|'|"/.test(content)) return "";
  let out = "";
  let i = 0;
  while (i < content.length) {
    const ch = content[i];
    if (ch === "(") {
      const lit = readLiteral(content, i + 1);
      out += lit.text;
      i = lit.end;
      continue;
    }
    // A new text line: Td / TD / T* / ET / ' / " operators.
    if (/\s/.test(content[i - 1] ?? " ")) {
      const op = /^(Td|TD|T\*|ET|Tm)\b/.exec(content.slice(i, i + 3));
      if (op && !out.endsWith("\n")) out += "\n";
    }
    i++;
  }
  return out;
}

/** Best-effort text from a PDF. Empty string when nothing is readable. */
export function extractPdfTextFallback(buffer: Buffer): string {
  const raw = buffer.toString("latin1");
  const parts: string[] = [];
  const re = /<<((?:(?!>>\s*stream)[\s\S])*?)>>\s*stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const dict = m[1];
    const start = m.index + m[0].length;
    const end = raw.indexOf("endstream", start);
    if (end < 0) break;
    re.lastIndex = end;
    if (/\/Subtype\s*\/(Image|Type1C|CIDFontType0C|OpenType)|\/Length1|\/Type\s*\/XRef/.test(dict)) continue;
    const decoded = decodeStream(dict, buffer.subarray(start, end));
    if (!decoded) continue;
    const text = textFromContent(decoded.toString("latin1"));
    if (text.trim()) parts.push(text);
  }
  return parts
    .join("\n")
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}
