/**
 * The footer used on every page (2026-11-23 brand update): a thin brand
 * gradient line, the logo + one-line description, three short link
 * columns (Product / Company / Legal) and the © line with the credit.
 */
import { Link } from "react-router-dom";
import { BrandMark, Wordmark } from "./BrandLogo";

export const GITHUB_URL = "https://github.com/x23huzaifa/MockMate-AI";

export default function SiteFooter() {
  return (
    <footer className="mm-footer mm-footer-full">
      <div className="mm-footer-line" aria-hidden="true" />
      <div className="mm-footer-grid">
        <div className="mm-footer-brand">
          <Link to="/" className="mm-brand" aria-label="MockMate AI home">
            <BrandMark size={30} />
            <Wordmark />
          </Link>
          <p>Upload your CV and practise a live voice interview. English and Urdu, results you can act on.</p>
        </div>
        <nav className="mm-footer-col" aria-label="Product">
          <h2>Product</h2>
          <ul>
            <li><Link to="/features">Features</Link></li>
            <li><Link to="/how-it-works">How it works</Link></li>
            <li><Link to="/register">Get started</Link></li>
          </ul>
        </nav>
        <nav className="mm-footer-col" aria-label="Company">
          <h2>Company</h2>
          <ul>
            <li><Link to="/about">About</Link></li>
            <li><Link to="/contact">Contact</Link></li>
            <li><Link to="/help">Help &amp; FAQ</Link></li>
            <li>
              <a href={GITHUB_URL} target="_blank" rel="noreferrer">
                GitHub
              </a>
            </li>
          </ul>
        </nav>
        <nav className="mm-footer-col" aria-label="Legal">
          <h2>Legal</h2>
          <ul>
            <li><Link to="/privacy">Privacy</Link></li>
            <li><Link to="/terms">Terms</Link></li>
          </ul>
        </nav>
      </div>
      <div className="mm-footer-bottom">
        <span>© 2026 MockMate AI. All rights reserved.</span>
        <span>Built by Muhammad Huzaifa · BS CS, IUB</span>
      </div>
    </footer>
  );
}
