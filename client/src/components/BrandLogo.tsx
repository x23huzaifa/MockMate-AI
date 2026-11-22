/**
 * MockMate brand (2026-11-21, logo approved by the user).
 *
 * The mark is a square crop of the approved logo picture: a real human
 * hand and a robot hand face to face (not touching) inside the colourful
 * ring, on a white rounded tile — so it looks the same in light and dark
 * mode. The wordmark is real text styled like the picture: "Mock" in
 * dark navy and "Mate" in a navy-to-teal gradient (see .mm-wordmark in
 * site.css).
 */
import { Link } from "react-router-dom";
import markUrl from "../assets/brand/mockmate-mark.webp";

/** The square mark only. `size` is the width and height in px. */
export function BrandMark({ size = 32 }: { size?: number }) {
  return (
    <img
      src={markUrl}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      className="mm-mark"
      decoding="async"
    />
  );
}

/** The "MockMate" wordmark text, optionally followed by a muted "AI". */
export function Wordmark({ withAi = true }: { withAi?: boolean }) {
  return (
    <span className="mm-wordmark">
      <span className="mm-wordmark-mock">Mock</span>
      <span className="mm-wordmark-mate">Mate</span>
      {withAi && <span className="mm-brand-ai"> AI</span>}
    </span>
  );
}

/** Mark + wordmark for the header. Links home unless `onClick` is given. */
export default function BrandLogo({ to = "/", onClick }: { to?: string; onClick?: () => void }) {
  const inner = (
    <>
      <BrandMark />
      <Wordmark />
    </>
  );
  if (onClick) {
    return (
      <button type="button" className="mm-brand" onClick={onClick} aria-label="MockMate AI home">
        {inner}
      </button>
    );
  }
  return (
    <Link to={to} className="mm-brand" aria-label="MockMate AI home">
      {inner}
    </Link>
  );
}
