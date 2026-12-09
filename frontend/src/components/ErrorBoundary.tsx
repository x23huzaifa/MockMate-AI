/**
 * Error boundary: if any page crashes while drawing, show a friendly
 * "something went wrong" card instead of a blank white screen.
 * The error is written to the browser console so we can still debug it.
 * Wrap the app's <Routes> in <ErrorBoundary> once (in App.tsx).
 */
import { Component, type ErrorInfo, type ReactNode } from "react";

/** The card shown after a crash. Exported so it can be tested on its own. */
export function FallbackView({ onReload }: { onReload?: () => void }) {
  return (
    <div className="mm-main mm-main-center" role="alert">
      <div className="mm-card" style={{ textAlign: "center", maxWidth: 420, width: "100%", boxSizing: "border-box" }}>
        <h1 className="mm-h1" style={{ fontSize: 22 }}>
          Kuch ghalat ho gaya — something went wrong
        </h1>
        <p className="mm-card-sub">This page hit an error. Reloading usually fixes it. Your saved interviews are safe.</p>
        <button type="button" className="mm-btn" onClick={onReload ?? (() => window.location.reload())}>
          Reload
        </button>
        {/* A plain <a>, not <Link>: the router itself may be what crashed. */}
        <p style={{ marginTop: 14 }}>
          <a className="mm-text-link" href="/">
            Go to home page
          </a>
        </p>
      </div>
    </div>
  );
}

interface Props {
  children: ReactNode;
}
interface State {
  hasError: boolean;
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  /** React calls this when a child throws: switch to the fallback card. */
  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  /** Log the real error for debugging (nothing is sent anywhere). */
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[ErrorBoundary] page crashed:", error, info.componentStack);
  }

  render() {
    if (this.state.hasError) return <FallbackView />;
    return this.props.children;
  }
}
