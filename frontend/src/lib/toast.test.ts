/**
 * Tests for the toast store: show, auto-hide after the timer, early
 * dismiss, subscribe/unsubscribe and the on-screen limit.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dismissToast, getToasts, MAX_TOASTS, resetToasts, showToast, subscribe } from "./toast";

beforeEach(() => {
  vi.useFakeTimers();
  resetToasts();
});
afterEach(() => {
  resetToasts();
  vi.useRealTimers();
});

describe("toast store", () => {
  it("shows a toast and hides it after the default 3 s", () => {
    showToast("Saved", "ok");
    expect(getToasts()).toEqual([expect.objectContaining({ message: "Saved", kind: "ok" })]);
    vi.advanceTimersByTime(2999);
    expect(getToasts()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(getToasts()).toHaveLength(0);
  });

  it("uses a custom duration and default kind info", () => {
    showToast("Hi", undefined, 500);
    expect(getToasts()[0].kind).toBe("info");
    vi.advanceTimersByTime(500);
    expect(getToasts()).toHaveLength(0);
  });

  it("can be dismissed early", () => {
    const id = showToast("Oops", "error");
    dismissToast(id);
    expect(getToasts()).toHaveLength(0);
  });

  it("notifies subscribers and stops after unsubscribe", () => {
    const seen: number[] = [];
    const off = subscribe((t) => seen.push(t.length));
    showToast("a", "info");
    vi.advanceTimersByTime(3000);
    off();
    showToast("b", "info");
    expect(seen).toEqual([1, 0]);
  });

  it("keeps at most MAX_TOASTS, dropping the oldest", () => {
    for (let i = 0; i < MAX_TOASTS + 2; i++) showToast(`m${i}`, "info");
    const msgs = getToasts().map((t) => t.message);
    expect(msgs).toHaveLength(MAX_TOASTS);
    expect(msgs[msgs.length - 1]).toBe(`m${MAX_TOASTS + 1}`);
  });
});
