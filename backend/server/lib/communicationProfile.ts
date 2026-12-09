/**
 * Communication profile (Batch F) — how the AI should talk to this user.
 *
 * Pure helpers only (no DB, no env): the stored row lives in
 * `user_communication_profiles` (one row per user, PK on userId) and is
 * loaded by server/lib/profileStore.ts. An absent row means the defaults
 * below — and the defaults are deliberately chosen so that a user who
 * never touches the settings page gets EXACTLY today's behaviour:
 * buildCommunicationProfileBlock() returns "" for the default profile,
 * so no prompt changes at all.
 *
 * Validation follows the hand-rolled style of server/lib/validation.ts
 * (human-readable error string, or null when valid). Partial updates
 * are allowed: only provided fields are validated and changed.
 */
import {
  COMMUNICATION_CHAT_LANGUAGES,
  COMMUNICATION_LANGUAGE_MIXES,
  COMMUNICATION_RESPONSE_LENGTHS,
  COMMUNICATION_TECHNICAL_DETAILS,
  COMMUNICATION_TONES,
} from "../../drizzle/schema.js";

export type LanguageMix = (typeof COMMUNICATION_LANGUAGE_MIXES)[number];
export type ResponseLength =
  (typeof COMMUNICATION_RESPONSE_LENGTHS)[number];
export type Tone = (typeof COMMUNICATION_TONES)[number];
export type TechnicalDetail =
  (typeof COMMUNICATION_TECHNICAL_DETAILS)[number];
export type ChatLanguage =
  (typeof COMMUNICATION_CHAT_LANGUAGES)[number];

/**
 * The profile as the API serves it (and as the prompt builders consume
 * it). speechRate is a number in code (the DB column is decimal(3,2),
 * which drizzle reads back as a string — profileStore.ts converts).
 */
export interface CommunicationProfile {
  chatLanguage: ChatLanguage;
  languageMix: LanguageMix;
  responseLength: ResponseLength;
  tone: Tone;
  technicalDetail: TechnicalDetail;
  /** TTS speed multiplier, 0.5 (slow) – 2.0 (fast). */
  speechRate: number;
  /** Browser voice name to prefer, or null for automatic (best match). */
  preferredVoiceName: string | null;
}

export const DEFAULT_COMMUNICATION_PROFILE: CommunicationProfile = {
  chatLanguage: "en",
  languageMix: "single",
  responseLength: "balanced",
  tone: "friendly",
  technicalDetail: "balanced",
  speechRate: 1,
  preferredVoiceName: null,
};

/** TTS speed bounds — the Web Speech API accepts 0.1–10, but outside
 * 0.5–2.0 speech is unusable for an interview; the UI slider uses the
 * same range. */
export const SPEECH_RATE_MIN = 0.5;
export const SPEECH_RATE_MAX = 2;
export const PREFERRED_VOICE_NAME_MAX_LENGTH = 255;

/** Clamp a rate into the usable range (used by the client voice helper
 * too, so a stored value can never break read-aloud). */
export function clampSpeechRate(rate: number): number {
  if (!Number.isFinite(rate)) return 1;
  return Math.min(SPEECH_RATE_MAX, Math.max(SPEECH_RATE_MIN, rate));
}

function isOneOf<T extends readonly string[]>(
  list: T,
  value: unknown
): value is T[number] {
  return typeof value === "string" && (list as readonly string[]).includes(value);
}

export interface ProfileValidationResult {
  ok: boolean;
  /** Cleaned partial profile (only the provided, valid fields). */
  value?: Partial<CommunicationProfile>;
  error?: string;
}

/**
 * Validate a PUT body. Unknown keys are ignored (same convention as
 * PUT /languages). At least one known field must be present.
 */
export function validateCommunicationProfileInput(
  body: unknown
): ProfileValidationResult {
  if (typeof body !== "object" || body === null) {
    return { ok: false, error: "Invalid request body." };
  }
  const record = body as Record<string, unknown>;
  const value: Partial<CommunicationProfile> = {};

  if (record.chatLanguage !== undefined && record.chatLanguage !== null) {
    if (!isOneOf(COMMUNICATION_CHAT_LANGUAGES, record.chatLanguage)) {
      return {
        ok: false,
        error: `chatLanguage must be one of: ${COMMUNICATION_CHAT_LANGUAGES.join(", ")}.`,
      };
    }
    value.chatLanguage = record.chatLanguage;
  }
  if (record.languageMix !== undefined && record.languageMix !== null) {
    if (!isOneOf(COMMUNICATION_LANGUAGE_MIXES, record.languageMix)) {
      return {
        ok: false,
        error: `languageMix must be one of: ${COMMUNICATION_LANGUAGE_MIXES.join(", ")}.`,
      };
    }
    value.languageMix = record.languageMix;
  }
  if (
    record.responseLength !== undefined &&
    record.responseLength !== null
  ) {
    if (!isOneOf(COMMUNICATION_RESPONSE_LENGTHS, record.responseLength)) {
      return {
        ok: false,
        error: `responseLength must be one of: ${COMMUNICATION_RESPONSE_LENGTHS.join(", ")}.`,
      };
    }
    value.responseLength = record.responseLength;
  }
  if (record.tone !== undefined && record.tone !== null) {
    if (!isOneOf(COMMUNICATION_TONES, record.tone)) {
      return {
        ok: false,
        error: `tone must be one of: ${COMMUNICATION_TONES.join(", ")}.`,
      };
    }
    value.tone = record.tone;
  }
  if (
    record.technicalDetail !== undefined &&
    record.technicalDetail !== null
  ) {
    if (!isOneOf(COMMUNICATION_TECHNICAL_DETAILS, record.technicalDetail)) {
      return {
        ok: false,
        error: `technicalDetail must be one of: ${COMMUNICATION_TECHNICAL_DETAILS.join(", ")}.`,
      };
    }
    value.technicalDetail = record.technicalDetail;
  }
  if (record.speechRate !== undefined && record.speechRate !== null) {
    const rate = record.speechRate;
    if (
      typeof rate !== "number" ||
      !Number.isFinite(rate) ||
      rate < SPEECH_RATE_MIN ||
      rate > SPEECH_RATE_MAX
    ) {
      return {
        ok: false,
        error: `speechRate must be a number between ${SPEECH_RATE_MIN} and ${SPEECH_RATE_MAX}.`,
      };
    }
    value.speechRate = rate;
  }
  if (
    record.preferredVoiceName !== undefined &&
    record.preferredVoiceName !== null
  ) {
    if (typeof record.preferredVoiceName !== "string") {
      return {
        ok: false,
        error: "preferredVoiceName must be a string or null.",
      };
    }
    const name = record.preferredVoiceName.trim();
    if (name.length > PREFERRED_VOICE_NAME_MAX_LENGTH) {
      return {
        ok: false,
        error: `preferredVoiceName must be at most ${PREFERRED_VOICE_NAME_MAX_LENGTH} characters.`,
      };
    }
    // Empty string clears the choice (back to automatic best match).
    value.preferredVoiceName = name.length === 0 ? null : name;
  }
  // Explicit null clears the voice choice (same as an empty string).
  if (record.preferredVoiceName === null) {
    value.preferredVoiceName = null;
  }

  if (Object.keys(value).length === 0) {
    return {
      ok: false,
      error: "Provide at least one communication setting to update.",
    };
  }
  return { ok: true, value };
}

/**
 * Prompt lines expressing the user's communication style. Returns ""
 * for the default profile — the caller's prompt is then byte-identical
 * to today's (no behaviour change for users who never set a profile).
 * The lines are phrased as instructions to the model about ITS replies,
 * never as user content, and they are inserted outside the
 * <<<UNTRUSTED DATA>>> blocks (the profile is the user's own settings,
 * not conversation content — but the values are allowlisted enums, so
 * no free text from the user can reach the prompt through here).
 */
export function buildCommunicationProfileBlock(
  profile: CommunicationProfile
): string {
  const lines: string[] = [];
  if (profile.tone !== "friendly") {
    lines.push(`Use a ${profile.tone} tone.`);
  }
  if (profile.responseLength === "short") {
    lines.push(
      "Keep replies short and to the point — a few sentences at most, no long lists unless asked."
    );
  } else if (profile.responseLength === "detailed") {
    lines.push(
      "Give thorough, detailed replies with examples where they help."
    );
  }
  if (profile.technicalDetail === "simple") {
    lines.push(
      "Explain technical ideas simply, avoiding jargon — assume no prior technical knowledge."
    );
  } else if (profile.technicalDetail === "detailed") {
    lines.push(
      "Go into technical depth where relevant — do not shy away from precise terms and detail."
    );
  }
  if (profile.languageMix === "mixed") {
    lines.push(
      "You may mix English with the user's preferred language naturally, the way the user writes — code-switching is welcome, not an error."
    );
  }
  return lines.join(" ");
}

/**
 * One style sentence for interview-question generation. Questions are
 * not replies, so only tone and length apply — and only when the user
 * changed them from the defaults (default profile → "").
 */
export function buildQuestionStyleLine(
  profile: CommunicationProfile | undefined
): string {
  if (!profile) return "";
  const parts: string[] = [];
  if (profile.tone !== "friendly") {
    parts.push(`Phrase questions in a ${profile.tone} tone.`);
  }
  if (profile.responseLength === "short") {
    parts.push("Keep each question short and direct.");
  } else if (profile.responseLength === "detailed") {
    parts.push("You may add a brief context sentence to each question.");
  }
  return parts.join(" ");
}
