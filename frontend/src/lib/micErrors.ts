/**
 * Turns a microphone error from getUserMedia() into a clear message with
 * steps to fix it. Every message also offers "switch to Text only", so
 * the interview can continue without a mic.
 */

export interface MicErrorInfo {
  title: string;
  steps: string[];
  canSwitchToText: true;
}

/** The error's name, e.g. "NotAllowedError" (works for DOMException and plain objects). */
function errorName(err: unknown): string {
  if (err && typeof err === "object" && "name" in err) return String((err as { name: unknown }).name);
  return "";
}

/** Map a getUserMedia error to a title + fix-it steps. */
export function micErrorMessage(err: unknown): MicErrorInfo {
  switch (errorName(err)) {
    case "NotAllowedError":
    case "PermissionDeniedError": // older Chrome name
    case "SecurityError":
      return {
        title: "Microphone is blocked",
        steps: [
          "Click the lock icon at the left of the address bar.",
          "Find Microphone and choose Allow.",
          "Reload the page.",
          "On Windows also check Settings → Privacy → Microphone and let your browser use it.",
        ],
        canSwitchToText: true,
      };
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "OverconstrainedError":
      return {
        title: "No microphone found",
        steps: [
          "Plug in a microphone or headset (or check the laptop's built-in mic is turned on).",
          "Then reload the page and try again.",
        ],
        canSwitchToText: true,
      };
    case "NotReadableError":
    case "TrackStartError":
      return {
        title: "Microphone is busy in another app",
        steps: [
          "Close other apps that may use the mic (Zoom, Teams, WhatsApp call, another browser tab).",
          "Then reload the page and try again.",
        ],
        canSwitchToText: true,
      };
    default:
      return {
        title: "Could not start the microphone",
        steps: ["Reload the page and try again.", "Use Chrome or Edge for voice."],
        canSwitchToText: true,
      };
  }
}
