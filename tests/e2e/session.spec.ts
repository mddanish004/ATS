import { expect, test } from "@playwright/test";
import { api, SEED_PASSWORD, signInViaUi } from "./helpers";

test.describe("Session lifecycle and immediate deactivation", () => {
  test("sign in, reload, sign out", async ({ page }) => {
    await signInViaUi(page, "admin@acme.test");
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
    await page.reload();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("button", { name: /^Sign in$/ })).toBeVisible();
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login/);
  });

  test("deactivated staff lose access immediately on their next request", async ({ browser }) => {
    const adminContext = await browser.newContext();
    const recruiterContext = await browser.newContext();
    const adminPage = await adminContext.newPage();
    const recruiterPage = await recruiterContext.newPage();

    await signInViaUi(adminPage, "admin@acme.test");
    await expect(adminPage).toHaveURL(/\/dashboard$/);
    await signInViaUi(recruiterPage, "recruiter2@acme.test");
    await expect(recruiterPage).toHaveURL(/\/dashboard$/);

    const usersRes = await api(adminPage.request, "GET", "/api/v1/auth/users");
    expect(usersRes.status).toBe(200);
    const users = (usersRes.json as { data: Array<{ id: string; email: string }> }).data;
    const target = users.find((u) => u.email === "recruiter2@acme.test");
    expect(target).toBeTruthy();

    try {
      const deactivate = await api(adminPage.request, "PATCH", `/api/v1/auth/users/${target!.id}`, { isActive: false });
      expect(deactivate.status).toBe(200);

      // Existing session must be refused immediately (is_active checked on every request).
      const jobsApi = await api(recruiterPage.request, "GET", "/api/v1/jobs");
      expect([401, 403]).toContain(jobsApi.status);
      await recruiterPage.goto("/dashboard");
      await expect(recruiterPage).not.toHaveURL(/\/dashboard$/);
    } finally {
      const restore = await api(adminPage.request, "PATCH", `/api/v1/auth/users/${target!.id}`, { isActive: true });
      expect(restore.status).toBe(200);
    }

    await recruiterPage.goto("/dashboard");
    await expect(recruiterPage).toHaveURL(/\/dashboard$/);
    await adminContext.close();
    await recruiterContext.close();
  });

  test("seeded staffing accounts can authenticate with the configured seed password", async ({ request }) => {
    expect(SEED_PASSWORD.length).toBeGreaterThanOrEqual(8);
    for (const email of ["admin@acme.test", "recruiter@acme.test", "manager@acme.test", "candidate@acme.test"]) {
      const res = await request.post("/api/auth/sign-in/email", {
        headers: { Origin: process.env.E2E_BASE_URL ?? "http://localhost:3000" },
        data: { email, password: SEED_PASSWORD },
      });
      expect(res.status(), email).toBe(200);
    }
  });
});
