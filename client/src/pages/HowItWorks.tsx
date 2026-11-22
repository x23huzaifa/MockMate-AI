/**
 * How it works (2026-11-21 rework): the four honest steps of the
 * live-interview flow, nothing about the hidden modules.
 */
import { Link } from "react-router-dom";
import PublicPage from "../components/PublicPage";

const STEPS: { title: string; text: string }[] = [
  { title: "Upload your CV", text: "Create an account and upload your CV (PDF or Word). It is read once and remembered, so next time you just press Start interview." },
  { title: "The interviewer greets you", text: "An AI interviewer says hello by name and asks its first question, built from your CV — like a real interviewer would." },
  { title: "Just talk", text: "The mic listens the whole time and shows your words live. After a short pause your answer is sent; the reply is streamed and spoken back." },
  { title: "End the call, see results", text: "Hang up when you are done (or the interviewer wraps up). You get job matches, a skill-gap list and the CV Builder." },
];

export default function HowItWorks() {
  return (
    <PublicPage>
      <p className="mm-kicker">How it works</p>
      <h1 className="mm-h1">Four steps, one conversation</h1>
      <p className="mm-lead">No forms, no submit button, no hints in the middle — it feels like a real interview call.</p>
      <div className="mm-grid">
        {STEPS.map((step, i) => (
          <div className="mm-tile" key={step.title}>
            <span className="mm-step-no">Step {i + 1}</span>
            <h2>{step.title}</h2>
            <p>{step.text}</p>
          </div>
        ))}
      </div>
      <div className="mm-actions">
        <Link to="/register" className="mm-pill-sm">Try it</Link>
        <Link to="/features" className="mm-pill-outline">Features</Link>
      </div>
    </PublicPage>
  );
}
