/**
 * Help page: easy answers to common questions — uploading a CV, the 4
 * interview modes, the 3 ways to talk, the microphone, internet, results
 * and Urdu. Public page (no login). Route: /help.
 */
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import PublicPage from "../components/PublicPage";

/** One question + answer. Kept as data so the page stays short. */
interface Faq {
  q: string;
  a: ReactNode;
}

const FAQS: Faq[] = [
  {
    q: "How do I upload my CV?",
    a: (
      <p>
        Press the upload button on the start screen and choose your CV file. PDF and Word (.docx) files work. Sara reads
        your CV and asks questions about your own studies, projects and skills.
      </p>
    ),
  },
  {
    q: "What are the 4 modes?",
    a: (
      <ul>
        <li>
          <strong>Coach mode</strong> (default) — after each answer Sara coaches you in easy words: what was good and a
          better line to say.
        </li>
        <li>
          <strong>Real interview + English check</strong> — like a real interview, no hints. Your English mistakes are
          listed on the results screen with the correct line.
        </li>
        <li>
          <strong>Learn to speak</strong> — Sara teaches you how to speak in interviews, step by step.
        </li>
        <li>
          <strong>Friend chat / English practice</strong> — a casual, friendly chat with gentle English help. No scores.
        </li>
      </ul>
    ),
  },
  {
    q: "What are the 3 ways to talk?",
    a: (
      <ul>
        <li>
          <strong>Voice only</strong> — you speak and Sara speaks back.
        </li>
        <li>
          <strong>Text only</strong> — you type and Sara replies in text.
        </li>
        <li>
          <strong>Voice + text</strong> — speak or type, whichever is easier at the moment.
        </li>
      </ul>
    ),
  },
  {
    q: "How do I allow the microphone?",
    a: (
      <>
        <p>In Chrome or Edge:</p>
        <ol>
          <li>Click the lock icon at the left of the address bar.</li>
          <li>Find Microphone and choose Allow.</li>
          <li>Reload the page.</li>
        </ol>
        <p>
          On Windows, also check Settings → Privacy → Microphone and make sure your browser may use it. If the mic still
          does not work, you can switch to Text only.
        </p>
      </>
    ),
  },
  {
    q: "Why do I need internet?",
    a: (
      <p>
        Sara uses Google Gemini, which runs online. With no internet Sara cannot reply — MockMate shows a message instead.
        Nothing is faked.
      </p>
    ),
  },
  {
    q: "What do the results show?",
    a: (
      <ul>
        <li>Feedback on each answer.</li>
        <li>English check (in Real interview mode).</li>
        <li>Skill gap — the skills for your role you have and the ones to learn.</li>
        <li>Job ideas that fit your CV.</li>
        <li>A CV Builder to make a clean CV.</li>
      </ul>
    ),
  },
  {
    q: "Are my results saved?",
    a: <p>Yes. Each finished interview is saved in Past interviews, so you can open it again later.</p>,
  },
  {
    q: "Can I use Urdu?",
    a: (
      <p>
        Yes. You can speak or type in Urdu. Sara replies in Urdu script or Roman Urdu — never in Hindi letters.
      </p>
    ),
  },
];

export const HELP_QUESTIONS = FAQS.map((f) => f.q);

export default function Help() {
  return (
    <PublicPage>
      <div className="mm-prose">
        <p className="mm-kicker">Help</p>
        <h1 className="mm-h1">Help &amp; FAQ</h1>
        <p>Short answers to the most common questions. Tap a question to open it.</p>
        {FAQS.map((f, i) => (
          <details key={f.q} open={i === 0} style={{ borderBottom: "1px solid var(--li-line)", padding: "10px 0" }}>
            <summary style={{ cursor: "pointer", fontWeight: 600 }}>
              <h2 style={{ display: "inline", fontSize: "inherit", margin: 0 }}>{f.q}</h2>
            </summary>
            <div style={{ paddingTop: 6 }}>{f.a}</div>
          </details>
        ))}
        <p style={{ marginTop: 20 }}>
          Still stuck? <Link to="/contact">Contact us</Link>.
        </p>
      </div>
    </PublicPage>
  );
}
