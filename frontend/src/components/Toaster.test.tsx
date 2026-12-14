/**
 * Tests for the Toaster view: it renders each toast with its kind class
 * inside one polite live region.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ToastList } from "./Toaster";

describe("ToastList", () => {
  it("renders toasts in a live region", () => {
    const html = renderToStaticMarkup(
      <ToastList
        toasts={[
          { id: 1, message: "Saved", kind: "ok" },
          { id: 2, message: "No internet", kind: "error" },
        ]}
      />
    );
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("mm-toast-ok");
    expect(html).toContain("mm-toast-error");
    expect(html).toContain("Saved");
    expect(html).toContain("No internet");
  });
});
