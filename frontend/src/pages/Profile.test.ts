/**
 * Dashboard home (2026-12-20): screenshot-style layout adapted to
 * MockMate, with Home / Practice / History / Resume in the logged-in
 * menu and no Cover letters, Trivia or minutes-left anywhere.
 */
import { describe, expect, it } from "vitest";
import headerSource from "../components/SiteHeader.tsx?raw";
import profileSource from "./Profile.tsx?raw";

describe("dashboard home design", () => {
  it("logged-in menu has only Home, Practice, History and Resume", () => {
    expect(headerSource).toContain(">Home<");
    expect(headerSource).toContain("Practice");
    expect(headerSource).toContain("History");
    expect(headerSource).toContain("Resume");
    expect(headerSource).not.toContain("minutes left");
    expect(headerSource).not.toContain("Cover letters");
    expect(headerSource).not.toContain("Trivia");
  });

  it("home shows greeting, Up next, This week, Practise, Recent and Resume", () => {
    expect(profileSource).toContain("Good morning");
    expect(profileSource).toContain("Good afternoon");
    expect(profileSource).toContain("Good evening");
    expect(profileSource).toContain("firstName");
    expect(profileSource).toContain("+ Practise for a specific job");
    expect(profileSource).toContain("Up next");
    expect(profileSource).toContain("This week");
    expect(profileSource).toContain("Average score");
    expect(profileSource).toContain("Recent sessions");
    expect(profileSource).toContain("No sessions yet");
    expect(profileSource).toContain("mm-dash-resume-row");
    expect(profileSource).not.toContain("Cover letters");
    expect(profileSource).not.toContain("Trivia");
    expect(profileSource).not.toContain("minutes left");
  });
});
