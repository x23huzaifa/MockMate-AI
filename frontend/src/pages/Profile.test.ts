/**
 * Dashboard home (2026-12-20): screenshot-style layout adapted to
 * MockMate, with Home / Practice / History / Resume in the logged-in
 * menu and no Cover letters, Trivia or minutes-left anywhere.
 */
import { describe, expect, it } from "vitest";
import headerSource from "../components/SiteHeader.tsx?raw";
import accountMenuSource from "../components/AccountMenu.tsx?raw";
import appSource from "../App.tsx?raw";
import profileSource from "./Profile.tsx?raw";

describe("dashboard home design", () => {
  it("logged-in menu has only Home, Practice, History and Resume", () => {
    const appNav = headerSource.match(
      /<nav className="mm-app-nav"[\s\S]*?<\/nav>/
    )?.[0];
    expect(appNav).toBeTruthy();
    const labels = [...appNav!.matchAll(/>\s*(Home|Practice|History|Resume)\s*</g)].map(
      (match) => match[1]
    );
    expect(labels).toEqual(["Home", "Practice", "History", "Resume"]);
    expect(appNav).toContain('to="/dashboard"');
    expect(appNav).toContain('to="/practice"');
    expect(appNav).toContain('to="/history"');
    expect(appNav).toContain('to="/resume"');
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

describe("profile drawer, My Profile and /dashboard (2026-12-20)", () => {
  it("drawer has only My Profile, Support and Logout — no Billing", () => {
    expect(accountMenuSource).toContain("My Profile");
    expect(accountMenuSource).toContain("Support");
    expect(accountMenuSource).toContain("Logout");
    expect(accountMenuSource).toContain('navigate("/profile")');
    expect(accountMenuSource).toContain('navigate("/help")');
    const menuBody = accountMenuSource.slice(accountMenuSource.indexOf('role="menu"'));
    expect(menuBody).not.toContain("Billing");
    expect(menuBody).not.toContain("Saved Jobs");
    expect(menuBody).not.toContain("Settings");
  });

  it("login lands on /dashboard and /profile is My Profile", () => {
    expect(appSource).toContain('path="/dashboard" element={<Profile view="dashboard" />}');
    expect(appSource).toContain('path="/profile" element={<Profile view="profile" />}');
    expect(headerSource).toContain('to="/dashboard"');
  });

  it("My Profile sections have no Plan and credits", () => {
    for (const label of ["Your details", "Job search goals", "Saved Jobs", "Account"]) {
      expect(profileSource).toContain(label);
    }
    expect(profileSource).not.toContain("Plan and credits");
    expect(profileSource).not.toContain("Billing");
  });
});

describe("profile completion (2026-12-21)", () => {
  it("Mentor section is gone and completion banner links to /profile", () => {
    expect(profileSource).not.toContain('label: "Mentor"');
    expect(profileSource).not.toContain("mm-mentor");
    expect(profileSource).toContain("Complete your profile first");
    expect(profileSource).toContain('to="/profile"');
    expect(profileSource).toContain("profile.completion.complete");
  });

  it("required fields, dropdowns and optional fields are labelled", () => {
    for (const label of [
      "Country (required)",
      "City (required)",
      "Education (required)",
      "Current status / role (required)",
      "Experience level (required)",
      "Target industry (required)",
      "Skills (required, comma separated)",
      "Phone (optional)",
      "LinkedIn link (optional)",
      "GitHub link (optional)",
      "Portfolio link (optional)",
      "Current job title (optional)",
    ]) {
      expect(profileSource).toContain(label);
    }
    expect(profileSource).toContain("EXPERIENCE_OPTIONS");
    expect(profileSource).toContain('"remote-job"');
    expect(profileSource).toContain('"internship"');
  });
});
