/**
 * Devanagari → Urdu script (2026-11-29).
 *
 * Why: when he speaks Urdu, speech-to-text (Gemini Live transcription or
 * the browser) sometimes writes his words in Hindi letters (Devanagari),
 * e.g. "मैं ने कंप्यूटर साइंस पढ़ी है". Spoken Urdu and Hindi sound the
 * same, so the words are right — only the letters are wrong. This turns
 * those letters into Urdu letters: "میں نے کمپیوٹر سائنس پڑھی ہے".
 *
 * Plain letter-by-letter rules, no AI, no network. English and Urdu text
 * pass through unchanged. LIMIT (honest): Urdu spells some Arabic/Persian
 * words with letters Hindi does not have (ص ث ط ح ذ ض ظ ع), so words like
 * "صاحب" may come out as "ساحب". It is readable Urdu, not perfect spelling.
 *
 * Shared file: the server imports it and the client imports the same copy.
 */

const DEVANAGARI_RE = /[\u0900-\u097F]/;

export function hasDevanagari(text: string): boolean {
  return DEVANAGARI_RE.test(text ?? "");
}

/** Consonants (the ़ nukta forms are listed separately below). */
const CONSONANTS: Record<string, string> = {
  क: "ک", ख: "کھ", ग: "گ", घ: "گھ", ङ: "ن",
  च: "چ", छ: "چھ", ज: "ج", झ: "جھ", ञ: "ن",
  ट: "ٹ", ठ: "ٹھ", ड: "ڈ", ढ: "ڈھ", ण: "ن",
  त: "ت", थ: "تھ", द: "د", ध: "دھ", न: "ن",
  प: "پ", फ: "پھ", ब: "ب", भ: "بھ", म: "م",
  य: "ی", र: "ر", ल: "ل", व: "و",
  श: "ش", ष: "ش", स: "س", ह: "ہ",
};

/** Consonant + nukta (Urdu sounds): क़ ख़ ग़ ज़ फ़ ड़ ढ़ (also precomposed). */
const NUKTA: Record<string, string> = {
  क: "ق", ख: "خ", ग: "غ", ज: "ز", फ: "ف", ड: "ڑ", ढ: "ڑھ", य: "ی",
};
const PRECOMPOSED: Record<string, string> = {
  "\u0958": "ق", "\u0959": "خ", "\u095A": "غ", "\u095B": "ز",
  "\u095C": "ڑ", "\u095D": "ڑھ", "\u095E": "ف", "\u095F": "ی",
};

/** Vowel letters at the start of a word / after another vowel. */
const VOWEL_START: Record<string, string> = {
  अ: "ا", आ: "آ", इ: "ا", ई: "ای", उ: "ا", ऊ: "او", ए: "ای", ऐ: "اے", ओ: "او", औ: "او", ऋ: "ر",
};
const VOWEL_MID: Record<string, string> = {
  अ: "ا", आ: "آ", इ: "ئ", ई: "ئی", उ: "ؤ", ऊ: "ؤ", ए: "ئے", ऐ: "ئے", ओ: "او", औ: "او", ऋ: "ر",
};

const DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const HALANT = "\u094D";
const NUKTA_SIGN = "\u093C";
const ANUSVARA = "\u0902";
const CHANDRABINDU = "\u0901";

function isDev(ch: string | undefined): boolean {
  return !!ch && DEVANAGARI_RE.test(ch);
}

/** One Devanagari word → Urdu letters. */
function word(w: string): string {
  const chars = [...w];
  let out = "";
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const next = chars[i + 1];
    // "े/ै" at the very end is ے (ہے); before ں it is ی (میں، ہیں).
    const atEnd = !isDev(next);
    if (CONSONANTS[ch] !== undefined) {
      // Doubled sound (च्छ in अच्छा, क्क in पक्का): Urdu writes it once.
      const after = chars[i + 2];
      if (next === HALANT && after && CONSONANTS[after]?.startsWith(CONSONANTS[ch])) {
        i++; // skip the halant too
        continue;
      }
      if (next === NUKTA_SIGN) {
        out += NUKTA[ch] ?? CONSONANTS[ch];
        i++;
      } else out += CONSONANTS[ch];
      continue;
    }
    if (PRECOMPOSED[ch]) {
      out += PRECOMPOSED[ch];
      continue;
    }
    if (VOWEL_START[ch]) {
      out += out === "" ? VOWEL_START[ch] : VOWEL_MID[ch];
      continue;
    }
    switch (ch) {
      case "\u093E": out += "ا"; break; // ा
      case "\u093F": break; // ि short i — Urdu does not write it
      case "\u0940": out += "ی"; break; // ी
      case "\u0941": break; // ु short u — not written
      case "\u0942": out += "و"; break; // ू
      case "\u0943": out += "ر"; break; // ृ
      case "\u0947": // े
      case "\u0948": // ै
        out += atEnd ? "ے" : "ی";
        break;
      case "\u094B": // ो
      case "\u094C": // ौ
        out += "و";
        break;
      case ANUSVARA:
      case CHANDRABINDU: {
        // ं at the word end is the nasal ں; before प/ब/भ/म it sounds م.
        if (!isDev(next)) out += "ں";
        else out += /[पबभम]/.test(next ?? "") ? "م" : "ن";
        break;
      }
      case "\u0903": out += "ہ"; break; // ः
      case HALANT: break; // joins two consonants — nothing to write
      case NUKTA_SIGN: break;
      case "\u0964": out += "۔"; break; // ।
      case "\u0965": out += "۔"; break; // ॥
      default:
        if (ch >= "\u0966" && ch <= "\u096F") out += DIGITS[ch.charCodeAt(0) - 0x0966];
        else if (!isDev(ch)) out += ch;
      // any other Devanagari sign is dropped rather than shown as Hindi
    }
  }
  return out;
}

/**
 * Replace every Devanagari word with Urdu letters; everything else
 * (English, Urdu, numbers, punctuation) stays exactly as it was.
 */
export function devanagariToUrdu(text: string): string {
  if (!text || !hasDevanagari(text)) return text ?? "";
  return text
    .replace(/[\u0900-\u097F]+/g, (w) => word(w))
    .replace(/\?/g, (q, i, all) => (hasUrduNear(all, i) ? "؟" : q))
    .replace(/,/g, (c, i, all) => (hasUrduNear(all, i) ? "،" : c));
}

/** Urdu letter just before position i (so "?" after Urdu becomes "؟"). */
function hasUrduNear(all: string, i: number): boolean {
  const before = all.slice(Math.max(0, i - 3), i);
  return /[\u0600-\u06FF]/.test(before);
}
