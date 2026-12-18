/**
 * Split-screen auth layout (2026-12-18): Login and Register share one
 * card with the form on the left and the MockMate poster on the right.
 * Design only — the email + password system is unchanged, so this also
 * checks no email-code / social-login controls crept in.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { AuthProvider } from "../lib/auth";
import { ThemeProvider } from "../pages/theme";
import AuthLayout from "./AuthLayout";

function render() {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={["/login"]}>
      <ThemeProvider>
        <AuthProvider>
          <AuthLayout heading="Welcome back">
            <form>
              <label htmlFor="login-email">Email</label>
              <input id="login-email" type="email" />
              <label htmlFor="login-password">Password</label>
              <input id="login-password" type="password" />
              <button type="submit">Log in</button>
            </form>
          </AuthLayout>
        </AuthProvider>
      </ThemeProvider>
    </MemoryRouter>
  );
}

describe("AuthLayout split screen", () => {
  it("renders form side and poster side in one card", () => {
    const html = render();
    expect(html).toContain("mm-auth-card");
    expect(html).toContain("mm-auth-form");
    expect(html).toContain("mm-auth-poster");
    expect(html).toContain("Welcome back");
    expect(html).toContain("Practise the interview");
    expect(html).toContain("Sample interview screen");
    expect(html).toContain("Any role, any language");
    expect(html).toContain("Feedback on every answer");
  });

  it("keeps the password form and adds no code/social login", () => {
    const html = render();
    expect(html).toContain('type="password"');
    expect(html).toContain("Log in");
    expect(html).not.toContain("Send me the code");
    expect(html).not.toContain("Continue with Google");
    expect(html).not.toContain("Continue with Apple");
  });

  it("links legal and help pages", () => {
    const html = render();
    expect(html).toContain('href="/terms"');
    expect(html).toContain('href="/privacy"');
    expect(html).toContain('href="/contact"');
  });
});
