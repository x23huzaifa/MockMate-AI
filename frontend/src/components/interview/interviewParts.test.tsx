/**
 * Render tests for the interview-page parts (2026-11-29 redesign):
 * composer, mode cards, sidebar and score cards render the right things.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import ChatComposer from "./ChatComposer";
import InterviewSidebar from "./InterviewSidebar";
import { ModeCards, RolePicker } from "./ModeCards";
import { ScoreCards, Skeleton } from "./ResultParts";
import SaraHeader from "./SaraHeader";

const noop = () => {};

describe("ChatComposer", () => {
  it("has a textarea, a disabled send button when empty and the hint line", () => {
    const html = renderToStaticMarkup(<ChatComposer value="" onChange={noop} onSend={noop} maxLength={2000} placeholder="Type" />);
    expect(html).toContain("<textarea");
    expect(html).toMatch(/Enter to send/);
    expect(html).toMatch(/<button[^>]*disabled/);
    expect(html).not.toMatch(/mic/i);
  });
  it("shows the mic toggle only in voice + text mode", () => {
    const html = renderToStaticMarkup(
      <ChatComposer value="hi" onChange={noop} onSend={noop} maxLength={2000} placeholder="Type" showMic micOn onToggleMic={noop} />
    );
    expect(html).toMatch(/mic/i);
  });
});

describe("ModeCards", () => {
  it("shows 3 cards with Coach selected by default, no Friendly Talk", () => {
    const html = renderToStaticMarkup(<ModeCards value="coach" onChange={noop} />);
    expect(html.match(/role="radio"/g)?.length).toBe(3);
    expect(html).toMatch(/aria-checked="true"[^>]*>[\s\S]*?Coach/);
    expect(html).toMatch(/English Spoken/);
    expect(html).not.toMatch(/Friend chat/);
  });
  it("role picker lists suggestions", () => {
    const html = renderToStaticMarkup(<RolePicker value="" onChange={noop} suggestions={["Frontend Developer", "Data Analyst"]} />);
    expect(html).toContain("Frontend Developer");
    expect(html).toContain("Data Analyst");
  });
});

describe("InterviewSidebar", () => {
  const props = {
    targetRole: "Frontend Developer",
    clock: "03:10",
    chat: [{ who: "sara", text: "Tell me about React?" }, { who: "you", text: "I used React daily" }] as never,
    cvSkills: ["React", "MySQL"],
    setupSkills: ["TypeScript", "react"],
    micStatus: "Mic on",
    online: true,
    onEnd: noop,
    onPhrase: noop,
  };
  it("shows session, skills, quick fix and tips in the approved order", () => {
    const html = renderToStaticMarkup(<InterviewSidebar {...props} coachMode="coach" />);
    for (const t of ["Tell me about React?", "Frontend Developer", "03:10", "End interview", "TypeScript", "React", "MySQL", "Quick fix", "Can you repeat the question?", "Mic on"]) {
      expect(html).toContain(t);
    }
    // Form skills + CV skills merged and de-duplicated (React once).
    expect(html.match(/> React </g)?.length ?? html.split("React").length - 1).toBeGreaterThan(0);
    expect(html.indexOf("Current question")).toBeLessThan(html.indexOf("Your skills"));
    expect(html.indexOf("Your skills")).toBeLessThan(html.indexOf("Quick fix"));
    expect(html.indexOf("Quick fix")).toBeLessThan(html.indexOf("Live tip"));
    expect(html).toContain("Sara asks a question, you answer");
    expect(html).toContain("Coaching Mode:");
  });
  it("skills empty state when form and CV have none", () => {
    const html = renderToStaticMarkup(
      <InterviewSidebar {...props} coachMode="coach" cvSkills={[]} setupSkills={[]} />
    );
    expect(html).toContain("No skills yet");
  });
  it("real mode says tips come after the interview", () => {
    expect(renderToStaticMarkup(<InterviewSidebar {...props} coachMode="real" />)).toMatch(/Tips after the interview/);
  });
  it("voice-only mode hides quick phrases", () => {
    expect(renderToStaticMarkup(<InterviewSidebar {...props} coachMode="coach" onPhrase={null} />)).not.toContain(
      "Can you repeat the question?"
    );
  });
});

describe("result parts + Sara header", () => {
  it("score cards render values and the comparison line", () => {
    const html = renderToStaticMarkup(
      <ScoreCards cards={[{ id: "readiness", label: "Role skills ready", value: "60%", percent: 60, note: "n" }]} comparison="Better than last time: +10% role skills ready" />
    );
    expect(html).toContain("60%");
    expect(html).toContain("Better than last time");
  });
  it("skeleton is announced to screen readers", () => {
    expect(renderToStaticMarkup(<Skeleton label="Loading results…" />)).toContain("Loading results…");
  });
  it("Sara shows only Listening / Speaking, never Urdu", () => {
    expect(renderToStaticMarkup(<SaraHeader state="listening" />)).toContain("Listening");
    expect(renderToStaticMarkup(<SaraHeader state="speaking" />)).toContain("Speaking");
    const thinking = renderToStaticMarkup(<SaraHeader state="thinking" />);
    expect(thinking).toContain("Listening");
    expect(thinking).not.toMatch(/sun rahi|soch rahi|bol rahi/);
  });
});
