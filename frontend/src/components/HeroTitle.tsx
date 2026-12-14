/**
 * The headline "MockMate interviews that feel real" (2026-11-29, Huzaifa):
 * - smaller than before (readable at 375 px wide);
 * - "MockMate" in the mm-10 logo gradient (peach → violet), with a plain
 *   violet fallback where gradient text is not supported;
 * - a light 3D look: stacked text-shadows in theme colours, and a small
 *   tilt that follows the mouse. No tilt on touch screens or when the
 *   system asks for reduced motion. CSS in site.css (.mm-hero-title).
 */
import { useEffect, useRef } from "react";

/** Max tilt in degrees — small on purpose so the text stays easy to read. */
const MAX_TILT = 6;

export default function HeroTitle({ className = "" }: { className?: string }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof window === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const x = (e.clientX / window.innerWidth) * 2 - 1; // -1 … 1
      const y = (e.clientY / window.innerHeight) * 2 - 1;
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        el.style.setProperty("--tilt-x", `${(-y * MAX_TILT).toFixed(2)}deg`);
        el.style.setProperty("--tilt-y", `${(x * MAX_TILT).toFixed(2)}deg`);
      });
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <h1 ref={ref} className={`li-title mm-landing-title mm-hero-title ${className}`.trim()}>
      <span className="mm-hero-brand">MockMate</span> <span className="mm-hero-rest">interviews that feel real</span>
    </h1>
  );
}
