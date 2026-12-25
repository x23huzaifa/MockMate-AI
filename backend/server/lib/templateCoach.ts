/**
 * Template interviewer helpers (used only when there is no Gemini key —
 * the viva fallback). Pure functions, no DB, no network.
 *
 * Fixes from the 29 Nov QA run:
 * - Gibberish ("asdkj qwe zzxq lorem blah") got "Okay." and the next
 *   question. Now the interviewer says it did not follow and asks again.
 * - A Roman Urdu answer got an English reply. Now the reply follows the
 *   candidate's language: English, Roman Urdu, or Urdu script.
 *   Never Hindi (Devanagari) script.
 * - The question quoted a whole CV summary line. Now only the short
 *   degree name is used ("BS Computer Science").
 */

/** Same three languages as TurnLanguage in liveInterview.ts. */
export type CoachLanguage = "en" | "ur" | "roman-ur";

/** One question in all three languages. */
export type LocalText = Record<CoachLanguage, string>;

// ---------------------------------------------------------------------------
// Gibberish check
// ---------------------------------------------------------------------------

/** Placeholder / keyboard-mash words that are never a real answer. */
const JUNK_WORDS = new Set(["lorem", "ipsum", "blah", "asdf", "qwerty", "xyz", "abc", "test", "dolor"]);
/** Keyboard rows people mash ("asdkj", "qwe", "zxc"). */
const MASH = /(asd|sdf|dfg|qwe|wer|zxc|xcv|jkl|hjk)/;
/** Real words with no vowel (tech acronyms) — not gibberish. */
const NO_VOWEL_OK = new Set(["html", "css", "sql", "php", "npm", "jwt", "dns", "tcp", "http", "https", "xml", "mvc", "crm", "gcp", "sdk", "nlp", "hmm", "mm"]);

function isJunkWord(w: string): boolean {
  if (JUNK_WORDS.has(w)) return true;
  if (w.length >= 3 && MASH.test(w)) return true;
  if (w.length >= 3 && !/[aeiouy]/.test(w) && !NO_VOWEL_OK.has(w)) return true;
  return false;
}

/**
 * True when an answer looks like keyboard mash, not words. Urdu script is
 * always treated as real words. Needs most of the words to be junk, so one
 * odd word in a real answer never triggers it.
 */
export function looksLikeGibberish(text: string): boolean {
  const t = (text ?? "").trim();
  if (!t) return false;
  if (/[\u0600-\u06FF]/.test(t)) return false;
  const words = t.toLowerCase().match(/[a-z]+/g) ?? [];
  if (words.length === 0) return true; // only digits / symbols
  const junk = words.filter(isJunkWord).length;
  if (words.length === 1) return junk === 1;
  return junk >= 2 && junk / words.length >= 0.6;
}

// ---------------------------------------------------------------------------
// Short education name
// ---------------------------------------------------------------------------

/**
 * "Final-year BS Computer Science student with hands-on experience…" →
 * "BS Computer Science". Returns null when no short degree name is found
 * (the caller then asks a general question instead of quoting the CV).
 */
export function shortEducation(line: string | null | undefined): string | null {
  const s = (line ?? "").replace(/\s+/g, " ").trim();
  if (!s) return null;
  // A short line that is just the degree (and maybe the university) is
  // quoted as it is; a long summary sentence is cut down to the degree.
  if (s.length <= 70 && !/\b(with|student|experience|years?|passionate|seeking)\b/i.test(s)) return s;
  const m = s.match(
    /\b(BS|BSc|BCS|BE|BBA|MBA|MS|MSc|MPhil|PhD|Bachelor(?:'s)?|Master(?:'s)?|Intermediate|FSc|ICS|Matric|Diploma|A[- ]?Levels?|O[- ]?Levels?)\b(?:\s+(?:of|in))?((?:\s+[A-Z][A-Za-z&]*){0,4})/
  );
  if (!m) return null;
  const degree = `${m[1]}${m[2] ?? ""}`.trim();
  return degree.length <= 50 ? degree : null;
}

// ---------------------------------------------------------------------------
// Fixed phrases in three languages
// ---------------------------------------------------------------------------

export const ACK: LocalText = {
  en: "Okay.",
  "roman-ur": "Theek hai.",
  ur: "ٹھیک ہے۔",
};

/** Said when the answer looked like gibberish; the same question follows. */
export const REASK: LocalText = {
  en: "Sorry, I couldn't follow that answer. Could you say it again in a sentence or two?",
  "roman-ur": "Maaf kijiye, mujhe yeh jawab samajh nahi aaya. Kya aap ek do jumlon mein dobara bata sakte hain?",
  ur: "معاف کیجیے، مجھے یہ جواب سمجھ نہیں آیا۔ کیا آپ ایک دو جملوں میں دوبارہ بتا سکتے ہیں؟",
};

/** Said after a very short answer, before the next question. */
export const SHORT_NUDGE: LocalText = {
  en: "Thanks. Next time, try to add one real example.",
  "roman-ur": "Shukriya. Agli baar ek asli misaal zaroor dein.",
  ur: "شکریہ۔ اگلی بار ایک اصل مثال ضرور دیں۔",
};

export function closingLine(name: string, lang: CoachLanguage): string {
  if (lang === "roman-ur") return `Shukriya, ${name}. Hamara interview yahan khatam hota hai — aap ke results ab tayyar hain.`;
  if (lang === "ur") return `شکریہ، ${name}۔ ہمارا انٹرویو یہاں ختم ہوتا ہے — آپ کے نتائج اب تیار ہیں۔`;
  return `Thank you, ${name}. That's the end of our interview — your results are ready now.`;
}

/** True when an interviewer turn was a re-ask (so the plan did not move on). */
export function isReask(text: string): boolean {
  return Object.values(REASK).some((r) => text.startsWith(r));
}

/** Words in an answer (Latin or Urdu script). */
export function wordCount(text: string): number {
  return ((text ?? "").match(/[\p{L}\p{N}'+#.]+/gu) ?? []).length;
}

// ---------------------------------------------------------------------------
// The question plan in three languages
// ---------------------------------------------------------------------------

/**
 * Exact questions in CV order, each in English / Roman Urdu / Urdu
 * script. Used ONLY by the template interviewer.
 */
export function localQuestionPlan(skills: string[], educationLine: string | null | undefined): LocalText[] {
  const top = skills.filter(Boolean).slice(0, 3);
  const degree = shortEducation(educationLine);
  const plan: LocalText[] = [
    {
      en: "Tell me a little about yourself — who you are and what you are looking for.",
      "roman-ur": "Apne baare mein thora sa batayein — aap kaun hain aur kis tarah ka kaam dhoond rahe hain?",
      ur: "اپنے بارے میں تھوڑا سا بتائیں — آپ کون ہیں اور کس طرح کا کام ڈھونڈ رہے ہیں؟",
    },
    {
      en: "Which role are you hoping to get, and why that role?",
      "roman-ur": "Aap kaunsa role chahte hain, aur wohi role kyun?",
      ur: "آپ کون سا رول چاہتے ہیں، اور وہی رول کیوں؟",
    },
    degree
      ? {
          en: `You studied ${degree}. What from your studies prepared you most for work?`,
          "roman-ur": `Aap ne ${degree} kiya hai. Padhai ki kaunsi cheez ne aap ko kaam ke liye sab se zyada tayyar kiya?`,
          ur: `آپ نے ${degree} کیا ہے۔ پڑھائی کی کون سی چیز نے آپ کو کام کے لیے سب سے زیادہ تیار کیا؟`,
        }
      : {
          en: "What from your studies or training prepared you most for work?",
          "roman-ur": "Padhai ya training ki kaunsi cheez ne aap ko kaam ke liye sab se zyada tayyar kiya?",
          ur: "پڑھائی یا ٹریننگ کی کون سی چیز نے آپ کو کام کے لیے سب سے زیادہ تیار کیا؟",
        },
    {
      en: "Walk me through one project you are proud of. What exactly did you build, and what was your part?",
      "roman-ur": "Apne kisi ek project ke baare mein batayein jis par aap ko fakhr hai. Aap ne exactly kya banaya, aur aap ka apna hissa kya tha?",
      ur: "اپنے کسی ایک پروجیکٹ کے بارے میں بتائیں جس پر آپ کو فخر ہے۔ آپ نے بالکل کیا بنایا، اور آپ کا اپنا حصہ کیا تھا؟",
    },
  ];
  if (top[0]) {
    plan.push({
      en: `You list ${top[0]}. Explain how you used it in a real piece of work.`,
      "roman-ur": `Aap ne CV mein ${top[0]} likha hai. Kisi asli kaam mein aap ne ise kaise use kiya?`,
      ur: `آپ نے سی وی میں ${top[0]} لکھا ہے۔ کسی اصل کام میں آپ نے اسے کیسے استعمال کیا؟`,
    });
  }
  if (top[1]) {
    plan.push({
      en: `How comfortable are you with ${top[1]}? Give me a concrete example.`,
      "roman-ur": `${top[1]} mein aap kitne comfortable hain? Ek concrete example dein.`,
      ur: `${top[1]} میں آپ کتنے کمفرٹیبل ہیں؟ ایک واضح مثال دیں۔`,
    });
  }
  if (top[2]) {
    plan.push({
      en: `If I gave you a task that needs ${top[2]} tomorrow, how would you approach it?`,
      "roman-ur": `Agar kal main aap ko aisa task doon jis mein ${top[2]} chahiye, to aap kaise shuru karenge?`,
      ur: `اگر کل میں آپ کو ایسا کام دوں جس میں ${top[2]} چاہیے، تو آپ کیسے شروع کریں گے؟`,
    });
  }
  plan.push(
    {
      en: "Tell me about a time something went wrong in a project or a team. What did you do?",
      "roman-ur": "Kisi aise waqt ke baare mein batayein jab project ya team mein kuch ghalat ho gaya. Aap ne kya kiya?",
      ur: "کسی ایسے وقت کے بارے میں بتائیں جب پروجیکٹ یا ٹیم میں کچھ غلط ہو گیا۔ آپ نے کیا کیا؟",
    },
    {
      en: "Where do you see yourself in two years?",
      "roman-ur": "Aap apne aap ko do saal baad kahan dekhte hain?",
      ur: "آپ اپنے آپ کو دو سال بعد کہاں دیکھتے ہیں؟",
    },
    {
      en: "Do you have any questions for me?",
      "roman-ur": "Kya aap mujh se koi sawal poochna chahenge?",
      ur: "کیا آپ مجھ سے کوئی سوال پوچھنا چاہیں گے؟",
    }
  );
  return plan;
}

// ---------------------------------------------------------------------------
// Hindi-script guard for Sara's replies
// ---------------------------------------------------------------------------

/** Devanagari (Hindi script) block. Sara must never write it. */
const DEVANAGARI = /[\u0900-\u097F]/;

export function hasDevanagari(text: string): boolean {
  return DEVANAGARI.test(text ?? "");
}

/**
 * Said instead of a reply that came back in Hindi script (fix 2026-11-29:
 * the "never Devanagari" rule used to live only in the prompt).
 */
export const SCRIPT_FALLBACK: LocalText = {
  en: "Sorry, let me put that more simply. Could you tell me a little more about your last answer?",
  "roman-ur": "Maaf kijiye, main aasaan alfaaz mein kehti hoon. Kya aap apne pichle jawab ke baare mein thora aur bata sakte hain?",
  ur: "معاف کیجیے، میں آسان الفاظ میں کہتی ہوں۔ کیا آپ اپنے پچھلے جواب کے بارے میں تھوڑا اور بتا سکتے ہیں؟",
};

// ---------------------------------------------------------------------------
// Friend chat + Learn to speak (template fallback only, 2026-11-29)
// ---------------------------------------------------------------------------

/** Friend chat: easy everyday questions, never interview questions. */
export const FRIEND_PLAN: LocalText[] = [
  { en: "How was your day today?", "roman-ur": "Aaj aap ka din kaisa guzra?", ur: "آج آپ کا دن کیسا گزرا؟" },
  { en: "What do you like to do in your free time?", "roman-ur": "Farigh waqt mein aap kya karna pasand karte hain?", ur: "فارغ وقت میں آپ کیا کرنا پسند کرتے ہیں؟" },
  { en: "What is your favourite food, and why?", "roman-ur": "Aap ka pasandeeda khana kya hai, aur kyun?", ur: "آپ کا پسندیدہ کھانا کیا ہے، اور کیوں؟" },
  { en: "Tell me about a place you would love to visit.", "roman-ur": "Kisi aisi jagah ke baare mein batayein jahan aap jana chahte hain.", ur: "کسی ایسی جگہ کے بارے میں بتائیں جہاں آپ جانا چاہتے ہیں۔" },
  { en: "What made you smile this week?", "roman-ur": "Is hafte kis baat ne aap ko muskurane par majboor kiya?", ur: "اس ہفتے کس بات نے آپ کو مسکرانے پر مجبور کیا؟" },
  { en: "What are you planning for the weekend?", "roman-ur": "Weekend ke liye kya plan hai?", ur: "ویک اینڈ کے لیے کیا پلان ہے؟" },
];

/** Learn to speak: one short lesson per turn — explain, model line, "your turn". */
export const TEACH_PLAN: LocalText[] = [
  {
    en: 'Lesson 1: "Tell me about yourself." Say who you are, what you do, and what you want, in 3 short lines. Model: "I am a computer science student. I build web apps with React. I want to start as a junior developer." Now you try.',
    "roman-ur": 'Sabaq 1: "Tell me about yourself." Teen chhoti lines mein batayein: aap kaun hain, kya karte hain, aur kya chahte hain. Misaal: "I am a computer science student. I build web apps with React. I want to start as a junior developer." Ab aap koshish karein.',
    ur: 'سبق 1: "Tell me about yourself." تین چھوٹی لائنوں میں بتائیں: آپ کون ہیں، کیا کرتے ہیں، اور کیا چاہتے ہیں۔ مثال: "I am a computer science student. I build web apps with React. I want to start as a junior developer." اب آپ کوشش کریں۔',
  },
  {
    en: 'Lesson 2: STAR answers — Situation, Task, Action, Result. Model: "In my final project (S), I had to match CVs to jobs (T). I used SBERT to compare them (A). Matching became much better (R)." Now tell me one project in STAR.',
    "roman-ur": 'Sabaq 2: STAR jawab — Situation, Task, Action, Result. Misaal: "In my final project (S), I had to match CVs to jobs (T). I used SBERT to compare them (A). Matching became much better (R)." Ab apna ek project STAR mein batayein.',
    ur: 'سبق 2: STAR جواب — Situation, Task, Action, Result۔ مثال: "In my final project (S), I had to match CVs to jobs (T). I used SBERT to compare them (A). Matching became much better (R)." اب اپنا ایک پروجیکٹ STAR میں بتائیں۔',
  },
  {
    en: 'Lesson 3: saying "I don\'t know" well. Model: "I haven\'t used that yet, but I learn fast. I would start with the official docs and a small test project." Now say it in your own words.',
    "roman-ur": 'Sabaq 3: "I don\'t know" achhe tareeqe se kehna. Misaal: "I haven\'t used that yet, but I learn fast. I would start with the official docs and a small test project." Ab apne alfaaz mein kahein.',
    ur: 'سبق 3: "I don\'t know" اچھے طریقے سے کہنا۔ مثال: "I haven\'t used that yet, but I learn fast. I would start with the official docs and a small test project." اب اپنے الفاظ میں کہیں۔',
  },
  {
    en: 'Lesson 4: fewer fillers. Instead of "um" or "basically", pause for one second. Model: "Good question. (pause) I would say my strongest skill is React." Now answer: what is your strongest skill?',
    "roman-ur": 'Sabaq 4: kam fillers. "um" ya "basically" ki jagah ek second ruk jayein. Misaal: "Good question. (pause) I would say my strongest skill is React." Ab batayein: aap ki sab se mazboot skill kya hai?',
    ur: 'سبق 4: کم فلرز۔ "um" یا "basically" کی جگہ ایک سیکنڈ رک جائیں۔ مثال: "Good question. (pause) I would say my strongest skill is React." اب بتائیں: آپ کی سب سے مضبوط اسکل کیا ہے؟',
  },
  {
    en: 'Lesson 5: ask a question at the end. Model: "What would my first month in this role look like?" Now ask me one question as if the interview is ending.',
    "roman-ur": 'Sabaq 5: aakhir mein ek sawal poochein. Misaal: "What would my first month in this role look like?" Ab mujh se ek sawal poochein jaise interview khatam ho raha ho.',
    ur: 'سبق 5: آخر میں ایک سوال پوچھیں۔ مثال: "What would my first month in this role look like?" اب مجھ سے ایک سوال پوچھیں جیسے انٹرویو ختم ہو رہا ہو۔',
  },
];

/** First line of the call, per mode (English; the plan line follows). */
export function templateOpening(name: string, mode: "coach" | "job" | "real" | "teach" | "friend"): string {
  if (mode === "friend") return `Hi ${name}! No interview today — let's just chat like friends. If I notice a small English mistake, I'll show you a better line.`;
  if (mode === "teach") return `Hello ${name}, welcome. Today I'll teach you how to speak in an interview, one short lesson at a time.`;
  if (mode === "real") return `Hello ${name}, welcome. I'll be your interviewer today — just relax and talk to me like you would in a real interview.`;
  if (mode === "job") return `Hello ${name}, welcome. I'm Sara, your coach for this specific job — I'll ask from the job description and your CV, and after each answer I'll help you say it better.`;
  return `Hello ${name}, welcome. I'm Sara, your interview coach — after each answer I'll give you a small tip.`;
}

