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
    micStatus: "Mic on",
    online: true,
    onEnd: noop,
    onPhrase: noop,
  };
  it("shows session, tip, skills, phrases and status cards", () => {
    const html = renderToStaticMarkup(<InterviewSidebar {...props} coachMode="coach" />);
    for (const t of ["Frontend Developer", "03:10", "End interview", "React", "MySQL", "Can you repeat the question?", "Mic on"]) {
      expect(html).toContain(t);
    }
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
  it("Sara is never blank while thinking", () => {
    expect(renderToStaticMarkup(<SaraHeader state="thinking" />)).toContain("Sara soch rahi hai");
  });
});
