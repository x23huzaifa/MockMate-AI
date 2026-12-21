/**
 * Save notifications auto-dismiss after 3–5 seconds (2026-12-21) so
 * they never stay stuck on the page after saving details.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import SaveNotice, { SAVE_NOTICE_MS } from "./SaveNotice";

describe("SaveNotice", () => {
  it("stays on screen only 3 to 5 seconds", () => {
    expect(SAVE_NOTICE_MS).toBeGreaterThanOrEqual(3000);
    expect(SAVE_NOTICE_MS).toBeLessThanOrEqual(5000);
  });

  it("renders the save message as a status alert", () => {
    const html = renderToStaticMarkup(
      <SaveNotice message="Profile saved." onDismiss={() => undefined} />
    );
    expect(html).toContain('role="status"');
    expect(html).toContain("mm-alert-ok");
    expect(html).toContain("Profile saved.");
  });
});
