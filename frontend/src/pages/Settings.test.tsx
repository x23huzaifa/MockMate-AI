/**
 * Tests for the Settings page (fix 2026-11-29): the pure form checks,
 * the "email not set" helper, and that the page renders both sections.
 * Runs in node — the page is rendered to a string, no browser needed.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import Settings, { validateChangePassword, validateDeletePassword } from "./Settings";
import { AuthProvider } from "../lib/auth";
import { ThemeProvider } from "./theme";
import { EMAIL_NOT_SET_TEXT, emailNotSet } from "../lib/emailSetup";

describe("validateChangePassword", () => {
  it("accepts a good change", () => {
    expect(validateChangePassword("old-pass-1", "new-pass-12", "new-pass-12")).toBeNull();
  });
  it("needs the current password", () => {
    expect(validateChangePassword("", "new-pass-12", "new-pass-12")).toBe("Please enter your current password.");
  });
  it("uses the server rules for the new password", () => {
    expect(validateChangePassword("old-pass-1", "short", "short")).toBe("Password must be at least 8 characters long.");
    expect(validateChangePassword("old-pass-1", "a".repeat(73), "a".repeat(73))).toBe("Password must be at most 72 bytes long.");
  });
  it("needs both new boxes to match", () => {
    expect(validateChangePassword("old-pass-1", "new-pass-12", "new-pass-13")).toBe("Passwords do not match.");
  });
  it("rejects the same password again", () => {
    expect(validateChangePassword("same-pass-1", "same-pass-1", "same-pass-1")).toMatch(/different/);
  });
});

describe("validateDeletePassword", () => {
  it("needs a password", () => {
    expect(validateDeletePassword("")).toMatch(/enter your password/);
    expect(validateDeletePassword("anything")).toBeNull();
  });
});

describe("emailNotSet", () => {
  it("is true only for emailConfigured: false", () => {
    expect(emailNotSet({ message: "x", emailConfigured: false })).toBe(true);
    expect(emailNotSet({ message: "x" })).toBe(false);
    expect(emailNotSet({ emailConfigured: true })).toBe(false);
    expect(emailNotSet(null)).toBe(false);
  });
  it("has the exact local-demo text", () => {
    expect(EMAIL_NOT_SET_TEXT).toBe(
      "Email is not set up on this computer — the link was printed in the server terminal (local demo)."
    );
  });
});

describe("Settings page", () => {
  it("renders the change-password and delete-account sections", () => {
    const html = renderToStaticMarkup(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter initialEntries={["/settings"]}>
            <Settings />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    );
    expect(html).toContain("Change password");
    expect(html).toContain("Current password");
    expect(html).toContain("Confirm new password");
    expect(html).toContain("Delete account");
    expect(html).toContain("Delete my account");
    // The confirm dialog only appears after the first click.
    expect(html).not.toContain("alertdialog");
  });
});
