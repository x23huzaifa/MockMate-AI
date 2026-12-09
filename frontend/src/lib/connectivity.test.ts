/**
 * Tests for the online/offline helpers (no browser needed: a plain
 * EventTarget stands in for window).
 */
import { describe, expect, it } from "vitest";
import { nextOnlineState, readOnline, watchOnline } from "./connectivity";

describe("connectivity", () => {
  it("readOnline", () => {
    expect(readOnline({ onLine: true })).toBe(true);
    expect(readOnline({ onLine: false })).toBe(false);
    expect(readOnline(undefined)).toBe(true);
    expect(readOnline({})).toBe(true);
  });

  it("nextOnlineState", () => {
    expect(nextOnlineState(true, "offline")).toBe(false);
    expect(nextOnlineState(false, "online")).toBe(true);
    expect(nextOnlineState(false, "focus")).toBe(false);
  });

  it("watchOnline reports events and stops after cleanup", () => {
    const target = new EventTarget();
    const seen: boolean[] = [];
    const stop = watchOnline(target as unknown as Window, (o) => seen.push(o));
    target.dispatchEvent(new Event("offline"));
    target.dispatchEvent(new Event("online"));
    stop();
    target.dispatchEvent(new Event("offline"));
    expect(seen).toEqual([false, true]);
  });
});
