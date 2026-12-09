/** Emailed links use APP_URL, never the (forgeable) Host header. */
import { describe, expect, it, vi } from "vitest";

vi.mock("../_core/env.js", () => ({ ENV: {} }));

describe("appBaseUrl", async () => {
  const { appBaseUrl } = await import("./auth");
  const forged = { protocol: "https", get: () => "evil.example" };

  it("uses APP_URL (trailing slash removed)", () => {
    expect(appBaseUrl(forged, { APP_URL: "https://mockmate.example/" })).toBe("https://mockmate.example");
    expect(appBaseUrl(forged, { APP_URL: " http://localhost:3100 " })).toBe("http://localhost:3100");
  });
  it("ignores a forged Host header; unset → localhost:<PORT>", () => {
    expect(appBaseUrl(forged, {})).toBe("http://localhost:3100");
    expect(appBaseUrl(forged, { PORT: "4000" })).toBe("http://localhost:4000");
  });
  it("a non-http APP_URL is not used", () => {
    expect(appBaseUrl(forged, { APP_URL: "javascript:alert(1)" })).toBe("http://localhost:3100");
    expect(appBaseUrl(forged, { APP_URL: "not a url" })).toBe("http://localhost:3100");
  });
});
