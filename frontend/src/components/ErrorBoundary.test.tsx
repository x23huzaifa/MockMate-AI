/**
 * Tests for the error boundary: the fallback card text and that a crash
 * switches the boundary into its error state.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import ErrorBoundary, { FallbackView } from "./ErrorBoundary";

describe("ErrorBoundary", () => {
  it("fallback shows the friendly message, a Reload button and a home link", () => {
    const html = renderToStaticMarkup(<FallbackView />);
    expect(html).toContain("Kuch ghalat ho gaya — something went wrong");
    expect(html).toContain(">Reload</button>");
    expect(html).toContain('href="/"');
    expect(html).toContain('role="alert"');
  });

  it("getDerivedStateFromError turns on the error state", () => {
    expect(ErrorBoundary.getDerivedStateFromError()).toEqual({ hasError: true });
  });

  it("renders children when nothing crashed", () => {
    const html = renderToStaticMarkup(
      <ErrorBoundary>
        <p>hello page</p>
      </ErrorBoundary>
    );
    expect(html).toBe("<p>hello page</p>");
  });

  it("componentDidCatch logs to the console", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const b = new ErrorBoundary({ children: null });
    b.componentDidCatch(new Error("boom"), { componentStack: "at X" });
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
