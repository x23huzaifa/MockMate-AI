/**
 * About page (2026-11-21 rework) — what MockMate AI is now, who built
 * it, how it works under the hood, and the honest limits.
 */
import { Link } from "react-router-dom";
import PublicPage from "../components/PublicPage";
import { GITHUB_URL } from "../components/SiteFooter";

export default function About() {
  return (
    <PublicPage>
      <div className="mm-prose">
        <p className="mm-kicker">About</p>
        <h1 className="mm-h1">About MockMate AI</h1>
        <p>
          MockMate AI is a live mock-interview app. You upload your CV, and an AI interviewer talks with you by voice
          and asks questions about your own background — then shows job matches, a skill-gap list and a CV Builder.
        </p>

        <h2>Who built it</h2>
        <p>
          Built by Muhammad Huzaifa, BS Computer Science, The Islamia University of Bahawalpur (IUB). Source code on{" "}
          <a href={GITHUB_URL} target="_blank" rel="noreferrer">
            GitHub
          </a>
          .
        </p>

        <h2>How it works</h2>
        <p>
          React + Vite + TypeScript in the browser, an Express (Node.js, TypeScript) REST API, and MySQL through Drizzle.
          The interviewer is Google&apos;s Gemini API. Your voice is turned into text, and the replies are spoken, by your
          browser&apos;s built-in Web Speech features — no extra paid service.
        </p>

        <h2>Honest limits</h2>
        <p>
          The interviewer and the results are AI practice feedback, not a human judgement and not a hiring
          prediction. Voice works best in Chrome or Edge.
        </p>

        <h2>Your data</h2>
        <p>
          Your account, CV and interviews belong to you. See the <Link to="/privacy">privacy policy</Link> for what is
          stored and how to delete it.
        </p>
      </div>
    </PublicPage>
  );
}
