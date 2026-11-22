/**
 * The one thin footer used on every page (2026-11-21 redesign):
 * About · Contact · Privacy · Terms, the credit line and the GitHub link.
 */
import { Link } from "react-router-dom";
import { BrandMark, Wordmark } from "./BrandLogo";

export const GITHUB_URL = "https://github.com/x23huzaifa/mockmate-ai";

export default function SiteFooter() {
  return (
    <footer className="mm-footer">
      <span className="mm-footer-credit">
        <BrandMark size={20} />
        <span>
          © 2026 <Wordmark /> · Built by Muhammad Huzaifa · BS CS, IUB
        </span>
      </span>
      <nav aria-label="Footer">
        <Link to="/about">About</Link>
        <Link to="/contact">Contact</Link>
        <Link to="/privacy">Privacy</Link>
        <Link to="/terms">Terms</Link>
        <a href={GITHUB_URL} target="_blank" rel="noreferrer">
          GitHub
        </a>
      </nav>
    </footer>
  );
}
