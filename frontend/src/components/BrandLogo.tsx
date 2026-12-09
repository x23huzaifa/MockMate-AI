/**
 * MockMate brand (2026-11-23, final logo "mm-10" picked by the user).
 *
 * The mark is the logo's interlocked "MM" monogram (orange → violet) on a
 * white rounded tile with a soft version of the logo's colour ring — the
 * full picture (hands + ring) is too detailed at 32 px, so small places
 * use the monogram only. The wordmark is real text: "Mock" in ink and
 * "Mate" in the monogram's orange-to-violet gradient (see .mm-wordmark in
 * site.css). The full hands picture lives on the landing hero.
 */
import { Link } from "react-router-dom";
import markUrl from "../assets/brand/mm-mark.webp";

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
