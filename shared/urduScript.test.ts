import { describe, expect, it } from "vitest";
import { devanagariToUrdu, hasDevanagari } from "./urduScript";

describe("devanagariToUrdu — his Urdu speech written in Hindi letters", () => {
  it("turns a Hindi-script Urdu sentence into Urdu script", () => {
    const out = devanagariToUrdu("मैं ने कंप्यूटर साइंस पढ़ी है");
    expect(out).toBe("میں نے کمپیوٹر سائنس پڑھی ہے");
    expect(hasDevanagari(out)).toBe(false);
  });
  it("handles common interview words", () => {
    expect(devanagariToUrdu("मेरा नाम हुज़ैफ़ा है")).toBe("میرا نام ہزیفا ہے");
    expect(devanagariToUrdu("नहीं")).toBe("نہیں");
    expect(devanagariToUrdu("अच्छा")).toBe("اچھا");
    expect(devanagariToUrdu("पक्का")).toBe("پکا");
    expect(devanagariToUrdu("ज़रूर")).toBe("زرور");
    expect(devanagariToUrdu("आप कैसे हैं?")).toBe("آپ کیسے ہیں؟");
  });
  it("never leaves any Devanagari letter behind", () => {
    const s = "क्षत्रिय ॐ ऋषि ॥ १२३";
    expect(hasDevanagari(devanagariToUrdu(s))).toBe(false);
    expect(devanagariToUrdu("१२३")).toBe("۱۲۳");
  });
  it("leaves English, Urdu and Roman Urdu exactly as they were", () => {
    for (const s of ["I have done a project in React, it was fun?", "میں نے پروجیکٹ بنایا", "Mujhe React aata hai", ""]) {
      expect(devanagariToUrdu(s)).toBe(s);
    }
  });
  it("mixed text: only the Hindi-letter words change", () => {
    expect(devanagariToUrdu("I used React और Node")).toBe("I used React اور Node");
  });
});
