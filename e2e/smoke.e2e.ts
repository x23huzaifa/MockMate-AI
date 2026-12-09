/**
 * End-to-end smoke test: a new user registers, logs in, uploads a CV,
 * does a short TEXT interview with Sara, ends it and sees the results.
 * It uses the real app (server + database) — run it while pnpm dev is on.
 * Works with or without a Gemini key (template mode answers instantly).
 */
import { expect, test } from "@playwright/test";

/** A tiny but real PDF CV (made here, so no personal file is needed). */
function testCvPdf(): Buffer {
  const lines = [
    "Test Candidate",
    "test.candidate@example.com",
    "Summary: Computer science student who builds web apps.",
    "Skills: React, Node.js, MySQL, TypeScript, REST APIs, Git",
    "Education: BS Computer Science, 2026",
    "Projects: Job matching website with React and Node.js",
  ];
  const text = lines.map((l, i) => `BT /F1 12 Tf 50 ${760 - i * 20} Td (${l}) Tj ET`).join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

test("register → upload CV → text interview → finish → results", async ({ page }) => {
  const email = `e2e${Date.now()}@example.com`;
  const password = "E2e-password-123";

  // 1. Register, then log in.
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Test Candidate");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.locator('button[type="submit"]').click();
  // Without email set up, the page says "Your account is ready" and stays.
  await expect(page.getByText(/account is ready|check your email|verify/i).first()).toBeVisible({ timeout: 30_000 });
  {
    await page.goto("/login");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.locator('button[type="submit"]').click();
  }
  await page.waitForURL(/\/live-interview/);

  // 2. Choose Text only (no microphone in a test browser), then upload.
  await page.getByRole("radio", { name: /Text only/ }).click();
  await page.locator('input[type="file"]').setInputFiles({ name: "test-cv.pdf", mimeType: "application/pdf", buffer: testCvPdf() });

  // 3. Sara speaks first; answer twice in the chat box.
  const box = page.getByPlaceholder(/Type your answer/);
  await expect(box).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(".li-msg-sara").first()).toBeVisible({ timeout: 60_000 });
  for (const answer of [
    "I am a computer science student and I build web apps with React and Node.js.",
    "In my project I made a job matching website and I used REST APIs and MySQL.",
  ]) {
    await expect(box).toBeEnabled({ timeout: 60_000 });
    await box.fill(answer);
    await box.press("Enter"); // Enter sends (Shift+Enter would add a new line)
    await expect(box).toHaveValue("");
  }

  // 4. End the interview and check the results screen.
  await page.getByRole("button", { name: /End interview/ }).first().click();
  await expect(page.getByText("Your next step")).toBeVisible({ timeout: 60_000 });
});
