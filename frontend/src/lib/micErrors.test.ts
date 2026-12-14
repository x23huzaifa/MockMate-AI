/**
 * Tests for micErrorMessage: each getUserMedia error name maps to the
 * right title, and every case offers switching to text.
 */
import { describe, expect, it } from "vitest";
import { micErrorMessage } from "./micErrors";

function domErr(name: string) {
  const e = new Error("x");
  e.name = name;
  return e;
}

describe("micErrorMessage", () => {
  it.each(["NotAllowedError", "SecurityError"])("%s → how to allow", (n) => {
    const m = micErrorMessage(domErr(n));
    expect(m.title).toBe("Microphone is blocked");
    expect(m.steps.join(" ")).toContain("lock icon");
    expect(m.steps.join(" ")).toContain("Privacy");
  });

  it.each(["NotFoundError", "OverconstrainedError"])("%s → no microphone", (n) => {
    expect(micErrorMessage(domErr(n)).title).toBe("No microphone found");
  });

  it("NotReadableError → busy", () => {
    expect(micErrorMessage(domErr("NotReadableError")).title).toBe("Microphone is busy in another app");
  });

  it("anything else → generic, and text is always offered", () => {
    for (const e of [domErr("AbortError"), null, "oops", { name: "NotAllowedError" }]) {
      const m = micErrorMessage(e);
      expect(m.canSwitchToText).toBe(true);
      expect(m.steps.length).toBeGreaterThan(0);
    }
    expect(micErrorMessage(null).title).toBe("Could not start the microphone");
    expect(micErrorMessage({ name: "NotAllowedError" }).title).toBe("Microphone is blocked");
  });
});
