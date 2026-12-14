/**
 * Tests for the TRUST_PROXY parser (Task 08, M-B6).
 *
 * Pure function, no env access — the env module calls it at boot, so a
 * bad value must throw there instead of silently trusting the wrong IPs.
 */
import { describe, expect, it } from "vitest";
import { parseTrustProxy } from "./trustProxy.js";

describe("parseTrustProxy", () => {
  it("defaults to false when unset or blank", () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy("")).toBe(false);
    expect(parseTrustProxy("   ")).toBe(false);
  });

  it("false values stay false", () => {
    expect(parseTrustProxy("false")).toBe(false);
    expect(parseTrustProxy("FALSE")).toBe(false);
    expect(parseTrustProxy("0")).toBe(false);
    expect(parseTrustProxy("off")).toBe(false);
  });

  it("true only from explicit true/on", () => {
    expect(parseTrustProxy("true")).toBe(true);
    expect(parseTrustProxy("on")).toBe(true);
  });

  it("hop counts are numbers, not booleans", () => {
    // "1" means trust one proxy — NOT "trust everything".
    expect(parseTrustProxy("1")).toBe(1);
    expect(parseTrustProxy("2")).toBe(2);
  });

  it("accepts Express presets", () => {
    expect(parseTrustProxy("loopback")).toBe("loopback");
    expect(parseTrustProxy("linklocal")).toBe("linklocal");
    expect(parseTrustProxy("uniquelocal")).toBe("uniquelocal");
    expect(parseTrustProxy(" Loopback ")).toBe("loopback");
  });

  it("accepts a single IP or CIDR", () => {
    expect(parseTrustProxy("127.0.0.1")).toBe("127.0.0.1");
    expect(parseTrustProxy("10.0.0.0/8")).toBe("10.0.0.0/8");
  });

  it("accepts a comma-separated list of IPs/CIDRs", () => {
    expect(parseTrustProxy("127.0.0.1, 10.0.0.0/8")).toEqual([
      "127.0.0.1",
      "10.0.0.0/8",
    ]);
  });

  it("throws on garbage instead of trusting it", () => {
    expect(() => parseTrustProxy("banana")).toThrow(/Invalid TRUST_PROXY/);
    expect(() => parseTrustProxy("127.0.0.1, banana")).toThrow(
      /Invalid TRUST_PROXY/
    );
    expect(() => parseTrustProxy("999")).toThrow(/Invalid TRUST_PROXY/);
    expect(() => parseTrustProxy(",")).toThrow(/Invalid TRUST_PROXY/);
  });
});
