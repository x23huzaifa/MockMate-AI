/**
 * Test for the Help page: it renders inside the real page frame and shows
 * every question heading plus the key facts (4 modes, mic steps, Urdu).
 */
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { AuthProvider } from "../lib/auth";
import { ThemeProvider } from "./theme";
import Help, { HELP_QUESTIONS } from "./Help";

describe("Help page", () => {
  it("shows all FAQ headings and key answers", () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={["/help"]}>
        <ThemeProvider>
          <AuthProvider>
            <Help />
          </AuthProvider>
        </ThemeProvider>
      </MemoryRouter>
    );
    expect(html).toContain("Help &amp; FAQ");
    expect(HELP_QUESTIONS.length).toBeGreaterThanOrEqual(7);
    for (const q of HELP_QUESTIONS) expect(html).toContain(q.replace(/&/g, "&amp;"));
    for (const s of ["Coach mode", "Real interview + English check", "Learn to speak", "Friend chat / English practice", "Voice only", "Text only", "Voice + text", "lock icon", "Google Gemini", "Past interviews", "never in Hindi letters"]) {
      expect(html).toContain(s);
    }
    expect(html).toContain("<details");
  });
});
