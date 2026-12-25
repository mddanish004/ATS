import { expect, test, type Page } from "@playwright/test";
import { api, poll, signInViaUi, uniqueSuffix, writeResumeFixture } from "./helpers";

async function getPendingApprovals(page: Page) {
  const res = await api(page.request, "GET", "/api/v1/approvals?status=pending&pageSize=100");
  const data = (res.json as { data: Array<{ id: string; actionType: string; actionPayload: Record<string, unknown>; createdAt: string }> }).data ?? [];
  return data;
}

test.describe("Critical recruiter and candidate journeys", () => {
  test("job creation → publish → candidate application → recruiter review → copilot approvals → interview scheduling", async ({ browser }) => {
    test.setTimeout(420_000);
    const suffix = uniqueSuffix();
    const jobTitle = `QA Automation Engineer E2E ${suffix}`;

    /* ------------------------- 1. Recruiter creates a job ------------------------ */
    const recruiterContext = await browser.newContext();
    const recruiterPage = await recruiterContext.newPage();
    await signInViaUi(recruiterPage, "recruiter@acme.test");
    await expect(recruiterPage).toHaveURL(/\/dashboard$/);

    await recruiterPage.goto("/jobs/new");
    await recruiterPage.locator("#job-title").fill(jobTitle);
    await recruiterPage.locator("#job-dept").fill("Engineering");
    await recruiterPage.locator("#job-location").fill("Bengaluru, India");
    await recruiterPage.locator("#job-description").fill(
      "We are hiring a QA Automation Engineer to build reliable browser and API test automation using Playwright and TypeScript. You will partner with engineers to prevent regressions and improve release confidence.",
    );
    await recruiterPage.locator("#job-resp").fill("Build Playwright end-to-end tests\nMaintain CI test pipelines");
    await recruiterPage.locator("#job-req").fill("Playwright, TypeScript, JavaScript");
    await recruiterPage.locator("#job-pref").fill("Docker, CI/CD");
    await recruiterPage.locator("#job-min-exp").fill("2");
    await recruiterPage.locator("#job-max-exp").fill("5");
    await recruiterPage.getByRole("button", { name: /Create draft/i }).click();
    await expect(recruiterPage).toHaveURL(/\/jobs\/[0-9a-f-]{36}$/, { timeout: 60_000 });
    await expect(recruiterPage.getByRole("heading", { name: jobTitle })).toBeVisible();

    // AI assist in mock mode fills the form for review; nothing publishes automatically.
    await recruiterPage.locator("#job-ai-prompt").fill("Emphasise reliable release automation and collaboration");
    await recruiterPage.getByRole("button", { name: /Generate draft/i }).click();
    await expect(recruiterPage.getByText(/AI suggestion loaded into the form/i)).toBeVisible({ timeout: 60_000 });
    await recruiterPage.getByRole("button", { name: /Save changes/i }).click();
    await expect(recruiterPage.getByText(/Job changes saved/i)).toBeVisible({ timeout: 60_000 });
    await recruiterPage.getByRole("button", { name: /^Publish job$/i }).click();
    await expect(recruiterPage.getByText(/Job published and visible in the careers portal/i)).toBeVisible({ timeout: 60_000 });

    // Verify it appears in the public careers listing and capture its slug.
    await recruiterPage.goto(`/careers/jobs?q=${encodeURIComponent(jobTitle)}`);
    const jobLink = recruiterPage.getByRole("link", { name: new RegExp(jobTitle) }).first();
    await expect(jobLink).toBeVisible({ timeout: 30_000 });
    const jobHref = await jobLink.getAttribute("href");
    expect(jobHref).toMatch(/^\/careers\/jobs\//);
    const slug = jobHref!.split("/").pop()!;

    /* --------------------------- 2. Candidate applies --------------------------- */
    const candidateContext = await browser.newContext();
    const candidatePage = await candidateContext.newPage();
    await candidatePage.goto(`/careers/jobs/${slug}`);
    await expect(candidatePage.getByRole("heading", { name: jobTitle })).toBeVisible();
    await candidatePage.getByRole("link", { name: /Sign in to apply/i }).click();
    await expect(candidatePage).toHaveURL(/\/candidate\/login\?next=/);
    await candidatePage.getByLabel("Work email").fill("candidate@acme.test");
    await candidatePage.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD ?? "");
    await candidatePage.getByRole("button", { name: /^Sign in$/ }).click();
    await expect(candidatePage).toHaveURL(new RegExp(`/careers/jobs/${slug}$`), { timeout: 60_000 });
    await expect(candidatePage.getByText(/Step 2/i)).toBeVisible({ timeout: 60_000 });

    const resumePath = writeResumeFixture(
      [
        "Ananya Rao",
        "Bengaluru, India | Email: candidate@acme.test | Phone: +91 98765 43210",
        "",
        "SUMMARY",
        "QA automation and backend engineer with 6 years of Python and Playwright testing experience.",
        "",
        "SKILLS",
        "Playwright, TypeScript, Python, FastAPI, PostgreSQL, Docker, CI/CD",
        "",
        "EXPERIENCE",
        "Senior Software Engineer — Nimbus Labs",
        "2021-03 - Present",
        "Built Playwright and TypeScript end-to-end suites and FastAPI services.",
        "",
        "EDUCATION",
        "B.Tech in Computer Science — University of Mumbai",
        "(2014-08 - 2018-06)",
      ],
      `e2e-resume-${suffix}.docx`,
    );
    await candidatePage.locator("#apply-resume-file").setInputFiles(resumePath);
    await candidatePage.getByRole("button", { name: /Upload resume/i }).click();
    await expect(candidatePage.getByText(/Uploaded and validated/i)).toBeVisible({ timeout: 90_000 });
    await candidatePage.getByRole("button", { name: /^Submit application$/i }).click();
    await expect(candidatePage.getByText(/Application submitted/i)).toBeVisible({ timeout: 90_000 });
    await candidatePage.goto("/candidate/applications");
    await expect(candidatePage.getByText(jobTitle).first()).toBeVisible({ timeout: 30_000 });
    await expect(candidatePage.getByText("Applied", { exact: true }).first()).toBeVisible();
    await candidateContext.close();

    /* --------------------------- 3. Recruiter reviews --------------------------- */
    await recruiterPage.goto("/candidates?search=Ananya");
    await expect(recruiterPage.getByRole("link", { name: "Ananya Rao" }).first()).toBeVisible({ timeout: 30_000 });
    await recruiterPage.getByRole("link", { name: "Ananya Rao" }).first().click();
    await expect(recruiterPage.getByRole("heading", { name: "Ananya Rao" })).toBeVisible({ timeout: 60_000 });
    await expect(recruiterPage.getByText("Explainable match").first()).toBeVisible();
    const [screenRes] = await Promise.all([
      recruiterPage.waitForResponse((r) => r.url().includes("/screen") && r.request().method() === "POST", { timeout: 90_000 }),
      recruiterPage.getByRole("button", { name: /Generate screening summary/i }).click(),
    ]);
    expect(screenRes.status()).toBe(200);
    await expect(recruiterPage.getByText("No screening summary generated yet.")).toHaveCount(0, { timeout: 90_000 });
    const [matchRes] = await Promise.all([
      recruiterPage.waitForResponse((r) => r.url().includes("/match") && r.request().method() === "POST", { timeout: 90_000 }),
      recruiterPage.getByRole("button", { name: /Recalculate match/i }).click(),
    ]);
    expect(matchRes.status()).toBe(200);
    await recruiterPage.waitForLoadState("networkidle").catch(() => undefined);
    await expect(recruiterPage.getByText(/Match score is based on stored resume evidence/i).first()).toBeVisible({ timeout: 90_000 });

    // Move the new application from Applied → Screening on the candidate profile.
    const stageSelect = recruiterPage.getByLabel(`New stage for ${jobTitle}`);
    await expect(stageSelect).toBeVisible({ timeout: 30_000 });
    await stageSelect.selectOption("screening");
    const stageCard = stageSelect.locator("xpath=ancestor::div[contains(@class,'rounded-md')][1]");
    const [transitionRes] = await Promise.all([
      recruiterPage.waitForResponse((r) => r.url().includes("/transition") && r.request().method() === "POST", { timeout: 90_000 }),
      stageCard.getByRole("button", { name: /^Move$/i }).click(),
    ]);
    expect(transitionRes.status()).toBe(200);
    // The candidate page reloads after a successful move; wait for the refreshed card.
    const refreshedCard = recruiterPage
      .getByLabel(`New stage for ${jobTitle}`)
      .locator("xpath=ancestor::div[contains(@class,'rounded-md')][1]");
    await expect(refreshedCard).toContainText("Current stage: Screening", { timeout: 90_000 });
    await recruiterPage.waitForLoadState("load").catch(() => undefined);
    await expect(recruiterPage.getByRole("heading", { name: "Activity timeline" })).toBeVisible({ timeout: 30_000 });

    /* ----------------------------- 4. Copilot flow ------------------------------ */
    await recruiterPage.goto("/copilot");
    await recruiterPage.getByRole("button", { name: "Show me the best matching candidates for Senior Python Developer" }).click();
    await expect(recruiterPage.getByText(/Ranked by explainable resume evidence/i)).toBeVisible({ timeout: 120_000 });

    await recruiterPage.locator("#copilot-input").fill("Draft interview invitations for the top three");
    await recruiterPage.getByRole("button", { name: /^Send$/ }).click();
    await expect(recruiterPage.getByText(/I prepared \d+ email draft\(s\) for review/i)).toBeVisible({ timeout: 180_000 });
    await expect(recruiterPage.getByText(/Nothing has been sent/i).first()).toBeVisible();

    const approveButtons = recruiterPage.getByRole("button", { name: "Approve", exact: true });
    await expect(approveButtons.first()).toBeVisible({ timeout: 30_000 });
    await approveButtons.first().click();
    await expect(recruiterPage.getByText("Approved and executed.").first()).toBeVisible({ timeout: 120_000 });
    await recruiterPage.getByRole("button", { name: "Approve", exact: true }).first().click();
    await expect(recruiterPage.getByText("Approved and executed.")).toHaveCount(2, { timeout: 120_000 });

    await recruiterPage.goto("/approvals?status=executed");
    await expect(recruiterPage.getByText(/SEND EMAIL/i).first()).toBeVisible({ timeout: 30_000 });

    /* -------------------------- 5. Calendar scheduling -------------------------- */
    const scheduleStartIso = new Date().toISOString();
    await recruiterPage.goto("/interviews/new");
    await recruiterPage.locator("#iv-app").selectOption({ index: 0 });
    const interviewerOptions = await recruiterPage.locator("#iv-interviewer option").allTextContents();
    const meeraOption = interviewerOptions.find((t) => t.includes("Meera Manager"));
    expect(meeraOption).toBeTruthy();
    await recruiterPage.locator("#iv-interviewer").selectOption({ label: meeraOption! });
    await recruiterPage.getByRole("button", { name: /Check interviewer availability/i }).click();
    const firstSlot = recruiterPage.locator("div.rounded-md.border.border-dashed button").first();
    await expect(firstSlot).toBeVisible({ timeout: 60_000 });
    await firstSlot.click();
    await recruiterPage.getByRole("button", { name: /^Schedule interview$/i }).click();
    await expect(recruiterPage).toHaveURL(/\/interviews\/[0-9a-f-]{36}$/, { timeout: 90_000 });
    const interviewId = recruiterPage.url().split("/").pop()!;
    await expect(recruiterPage.getByText(/Calendar event/i).first()).toBeVisible();

    const newApprovals = await poll(
      async () => {
        const pending = await getPendingApprovals(recruiterPage);
        return pending.filter((a) => a.createdAt >= scheduleStartIso || a.actionPayload?.interviewId === interviewId);
      },
      (items) =>
        items.some((a) => a.actionType === "CREATE_CALENDAR_EVENT" && a.actionPayload?.interviewId === interviewId) &&
        items.some((a) => a.actionType === "SEND_EMAIL" && String(a.actionPayload?.subject ?? "").includes("Interview invitation")),
      150_000,
      2500,
    );
    const calendarApproval = newApprovals.find((a) => a.actionType === "CREATE_CALENDAR_EVENT" && a.actionPayload?.interviewId === interviewId)!;
    const inviteApproval = newApprovals.find((a) => a.actionType === "SEND_EMAIL" && String(a.actionPayload?.subject ?? "").includes("Interview invitation"))!;

    await recruiterPage.goto("/approvals?status=pending");
    for (const approvalId of [calendarApproval.id, inviteApproval.id]) {
      const card = recruiterPage.locator("div.rounded-lg", { hasText: approvalId }).first();
      await expect(card).toBeVisible({ timeout: 30_000 });
      const approveResponse = recruiterPage.waitForResponse(
        (res) => res.url().includes(`/api/v1/approvals/${approvalId}/approve`) && res.request().method() === "POST",
        { timeout: 90_000 },
      );
      await card.getByRole("button", { name: /Approve & execute/i }).click();
      const response = await approveResponse;
      expect(response.status()).toBe(200);
      await recruiterPage.waitForTimeout(1500);
      if (approvalId === calendarApproval.id) {
        await recruiterPage.goto("/approvals?status=pending");
      }
    }

    const detail = await poll(
      async () => {
        const res = await api(recruiterPage.request, "GET", `/api/v1/interviews/${interviewId}`);
        return res;
      },
      (r) => {
        const data = (r.json as { data?: { interview?: { calendarEventId?: string | null } } }).data;
        return Boolean(data?.interview?.calendarEventId?.startsWith("dev-event-"));
      },
      150_000,
      3000,
    );
    const interviewData = (detail.json as { data: { interview: { calendarEventId: string } } }).data;
    expect(interviewData.interview.calendarEventId).toMatch(/^dev-event-/);

    await recruiterPage.goto(`/interviews/${interviewId}`);
    await expect(recruiterPage.getByText(interviewData.interview.calendarEventId).first()).toBeVisible({ timeout: 30_000 });

    await recruiterContext.close();
  });
});
