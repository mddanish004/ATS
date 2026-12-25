import { request as playwrightRequest } from "@playwright/test";
import { Pool } from "pg";
import { expect, test } from "@playwright/test";
import { api, BASE_URL, SEED_PASSWORD, uniqueSuffix } from "./helpers";

test.describe("Tenant isolation", () => {
  test("a second organization cannot read or mutate the first organization's records", async () => {
    const suffix = uniqueSuffix();
    const email = `tenant-e2e-${suffix}@example.test`;
    const password = `TenantPass!${suffix}`;

    // Admin of the seeded Acme tenant for establishing reference records.
    const acme = await playwrightRequest.newContext({ baseURL: BASE_URL });
    const other = await playwrightRequest.newContext({ baseURL: BASE_URL });
    const pool = new Pool({ connectionString: process.env.DATABASE_URL_UNPOOLED!, max: 1 });
    let otherOrgId: string | null = null;

    try {
      const acmeLogin = await api(acme, "POST", "/api/auth/sign-in/email", { email: "admin@acme.test", password: SEED_PASSWORD });
      expect(acmeLogin.status).toBe(200);
      const acmeCandidates = await api(acme, "GET", "/api/v1/candidates?pageSize=1");
      expect(acmeCandidates.status).toBe(200);
      const acmeCandidateId = (acmeCandidates.json as { data: Array<{ id: string }> }).data[0]!.id;
      const acmeJobs = await api(acme, "GET", "/api/v1/jobs?pageSize=1");
      const acmeJobId = (acmeJobs.json as { data: Array<{ id: string }> }).data[0]!.id;
      const acmeMe = await api(acme, "GET", "/api/v1/auth/me");
      const acmeOrgId = (acmeMe.json as { data: { memberships: Array<{ organizationId: string }> } }).data.memberships[0]!.organizationId;

      // New identity + organization B.
      const signUp = await api(other, "POST", "/api/auth/sign-up/email", {
        email,
        password,
        name: "Tenant B Admin",
      });
      expect(signUp.status).toBe(200);
      const createdOrg = await api(other, "POST", "/api/v1/auth/organizations", {
        name: `Tenant B ${suffix}`,
        slug: `tenant-b-${suffix}`,
        timezone: "UTC",
      });
      expect(createdOrg.status).toBe(201);
      otherOrgId = (createdOrg.json as { data: { organization: { id: string } } }).data.organization.id;
      const orgHeader = { "X-Organization-Id": otherOrgId };

      // Org B sees an empty tenant.
      const bJobs = await api(other, "GET", "/api/v1/jobs", undefined, orgHeader);
      expect(bJobs.status).toBe(200);
      expect((bJobs.json as { data: unknown[] }).data).toHaveLength(0);
      const bCandidates = await api(other, "GET", "/api/v1/candidates", undefined, orgHeader);
      expect((bCandidates.json as { data: unknown[] }).data).toHaveLength(0);

      // Direct record access across tenants is denied (RLS + service scoping).
      expect((await api(other, "GET", `/api/v1/candidates/${acmeCandidateId}`, undefined, orgHeader)).status).toBe(404);
      expect((await api(other, "GET", `/api/v1/candidates/${acmeCandidateId}/resume`, undefined, orgHeader)).status).toBe(404);
      expect((await api(other, "GET", `/api/v1/candidates/${acmeCandidateId}/timeline`, undefined, orgHeader)).status).toBe(404);
      expect((await api(other, "GET", `/api/v1/jobs/${acmeJobId}`, undefined, orgHeader)).status).toBe(404);
      expect((await api(other, "GET", `/api/v1/jobs/${acmeJobId}/applications`, undefined, orgHeader)).status).toBe(404);
      expect((await api(other, "GET", `/api/v1/interviews`, undefined, orgHeader)).status).toBe(200);
      const bApplications = await api(other, "GET", "/api/v1/applications", undefined, orgHeader);
      expect((bApplications.json as { data: unknown[] }).data).toHaveLength(0);

      // Claiming Acme's organization id via header is rejected.
      const forged = await api(other, "GET", "/api/v1/jobs", undefined, { "X-Organization-Id": acmeOrgId });
      expect(forged.status).toBe(403);
      expect((forged.json as { error: { code: string } }).error.code).toBe("FORBIDDEN");

      // Mutating a foreign record is rejected.
      const patchForeign = await api(other, "PATCH", `/api/v1/jobs/${acmeJobId}`, { title: "Hijacked" }, orgHeader);
      expect(patchForeign.status).toBe(404);

      // DB-level check: B's org has no rows referencing Acme entities.
      const leaked = await pool.query(
        "select count(*)::int as n from applications where organization_id = $1",
        [otherOrgId],
      );
      expect(leaked.rows[0].n).toBe(0);

      // Organization A data is unchanged.
      const still = await pool.query("select title from jobs where id = $1", [acmeJobId]);
      expect(still.rows[0].title).not.toBe("Hijacked");
    } finally {
      await acme.dispose();
      await other.dispose();
      if (otherOrgId) {
        await pool.query("delete from organizations where id = $1", [otherOrgId]).catch(() => undefined);
      }
      await pool.end();
    }
  });
});
