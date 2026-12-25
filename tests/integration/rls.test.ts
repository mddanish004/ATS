import crypto from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ownerUrl = process.env.DATABASE_URL_UNPOOLED!;
const appUrl = process.env.DATABASE_URL!;

const ownerPool = new Pool({ connectionString: ownerUrl, max: 2 });
const appPool = new Pool({ connectionString: appUrl, max: 2 });

let orgId: string;
let org2Id: string;
let candidateAuthId: string;
let candidateId: string;
let candidate2Id: string;
let draftJobId: string;
const tempOrgSlug = `rls-test-${crypto.randomUUID().slice(0, 8)}`;

beforeAll(async () => {
  const org = await ownerPool.query("select id from organizations where slug = 'acme-technologies'");
  orgId = org.rows[0].id;
  org2Id = crypto.randomUUID();
  candidate2Id = crypto.randomUUID();
  draftJobId = crypto.randomUUID();

  await ownerPool.query(
    "insert into organizations (id, name, slug, timezone) values ($1, $2, $3, 'UTC')",
    [org2Id, "RLS Test Org", tempOrgSlug],
  );
  await ownerPool.query(
    "insert into candidates (id, organization_id, full_name, email) values ($1, $2, 'Other Tenant Candidate', 'other-tenant@example.test')",
    [candidate2Id, org2Id],
  );
  await ownerPool.query(
    "insert into jobs (id, organization_id, title, slug, status, description) values ($1, $2, 'Draft RLS Job', $3, 'draft', 'Draft job for RLS test')",
    [draftJobId, org2Id, `rls-draft-${crypto.randomUUID().slice(0, 8)}`],
  );

  const candidate = await ownerPool.query(
    "select id, auth_user_id from candidates where organization_id = $1 and auth_user_id is not null limit 1",
    [orgId],
  );
  candidateId = candidate.rows[0].id;
  candidateAuthId = candidate.rows[0].auth_user_id;
});

afterAll(async () => {
  await ownerPool.query("delete from organizations where id = $1", [org2Id]);
  await ownerPool.end();
  await appPool.end();
});

describe("Postgres role and RLS enforcement (connected as ats_app)", () => {
  it("runs as the least-privileged ats_app role without BYPASSRLS or SUPERUSER", async () => {
    const client = await appPool.connect();
    try {
      const who = await client.query("select current_user");
      expect(who.rows[0].current_user).toBe("ats_app");
    } finally {
      client.release();
    }
    const role = await ownerPool.query("select rolsuper, rolbypassrls from pg_roles where rolname = 'ats_app'");
    expect(role.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
  });

  it("gives ats_app append-only access to audit_logs", async () => {
    const privileges = await ownerPool.query(`
      select
        has_table_privilege('ats_app', 'audit_logs', 'SELECT') as can_select,
        has_table_privilege('ats_app', 'audit_logs', 'INSERT') as can_insert,
        has_table_privilege('ats_app', 'audit_logs', 'UPDATE') as can_update,
        has_table_privilege('ats_app', 'audit_logs', 'DELETE') as can_delete,
        has_table_privilege('ats_app', 'public.audit_logs', 'TRUNCATE') as can_truncate
    `);
    expect(privileges.rows[0]).toEqual({
      can_select: true,
      can_insert: true,
      can_update: false,
      can_delete: false,
      can_truncate: false,
    });
  });

  it("isolates organization-owned rows by app.org_id and rejects cross-tenant writes", async () => {
    const client = await appPool.connect();
    try {
      await client.query("begin");
      await client.query("select set_config('app.org_id', $1, true)", [orgId]);

      const own = await client.query("select count(*)::int as n from candidates");
      expect(own.rows[0].n).toBeGreaterThanOrEqual(15);

      const other = await client.query("select count(*)::int as n from candidates where organization_id = $1", [org2Id]);
      expect(other.rows[0].n).toBe(0);

      const otherJob = await client.query("select count(*)::int as n from jobs where organization_id = $1", [org2Id]);
      expect(otherJob.rows[0].n).toBe(0);

      await expect(
        client.query("insert into candidates (organization_id, full_name, email) values ($1, 'Injected', 'injected@example.test')", [org2Id]),
      ).rejects.toThrow(/row-level security|violates/i);

      await client.query("rollback");
    } finally {
      client.release();
    }
  });

  it("does not leak tenant context across pooled transactions", async () => {
    const client = await appPool.connect();
    try {
      await client.query("begin");
      await client.query("select set_config('app.org_id', $1, true)", [orgId]);
      const inside = await client.query("select count(*)::int as n from candidates");
      expect(inside.rows[0].n).toBeGreaterThan(0);
      await client.query("commit");

      // Same pooled client, new implicit transaction: transaction-local GUC is gone.
      const outside = await client.query("select count(*)::int as n from candidates");
      expect(outside.rows[0].n).toBe(0);
    } finally {
      client.release();
    }
  });

  it("allows public reads of published jobs and organizations only when app.public is set", async () => {
    const client = await appPool.connect();
    try {
      await client.query("begin");
      await client.query("select set_config('app.public', 'true', true)");
      const jobs = await client.query("select count(*)::int as n from jobs");
      const published = await client.query("select count(*)::int as n from jobs where status = 'published' and deleted_at is null");
      expect(jobs.rows[0].n).toBe(published.rows[0].n);
      const draft = await client.query("select count(*)::int as n from jobs where id = $1", [draftJobId]);
      expect(draft.rows[0].n).toBe(0);
      const orgs = await client.query("select count(*)::int as n from organizations");
      expect(orgs.rows[0].n).toBeGreaterThanOrEqual(1);
      const orgCount = await ownerPool.query("select count(*)::int as n from organizations");
      expect(orgs.rows[0].n).toBe(orgCount.rows[0].n);
      await client.query("rollback");
    } finally {
      client.release();
    }
  });

  it("limits candidate self-service reads to the candidate's own records and hides AI matches", async () => {
    const client = await appPool.connect();
    try {
      await client.query("begin");
      await client.query("select set_config('app.auth_user_id', $1, true)", [candidateAuthId]);
      await client.query("select set_config('app.public', 'true', true)");

      const candidates = await client.query("select id from candidates");
      expect(candidates.rows).toHaveLength(1);
      expect(candidates.rows[0].id).toBe(candidateId);

      const applications = await client.query("select candidate_id from applications");
      expect(applications.rows.length).toBeGreaterThan(0);
      expect(applications.rows.every((r) => r.candidate_id === candidateId)).toBe(true);

      const matches = await client.query("select count(*)::int as n from candidate_job_matches");
      expect(matches.rows[0].n).toBe(0);

      await client.query("rollback");
    } finally {
      client.release();
    }
  });

  it("prevents ats_app from updating audit_logs even inside valid tenant context", async () => {
    const client = await appPool.connect();
    try {
      await client.query("begin");
      await client.query("select set_config('app.org_id', $1, true)", [orgId]);
      await expect(
        client.query("update audit_logs set action = 'tampered' where organization_id = $1", [orgId]),
      ).rejects.toThrow(/permission denied/i);
      await client.query("rollback");

      await client.query("begin");
      await client.query("select set_config('app.org_id', $1, true)", [orgId]);
      await expect(
        client.query("delete from audit_logs where organization_id = $1", [orgId]),
      ).rejects.toThrow(/permission denied/i);
      await client.query("rollback");
    } finally {
      client.release();
    }
  });

  it("enforces composite foreign keys so children cannot reference another tenant's parent", async () => {
    await expect(
      ownerPool.query(
        "insert into applications (organization_id, candidate_id, job_id) values ($1, $2, $3)",
        [orgId, candidate2Id, draftJobId],
      ),
    ).rejects.toThrow(/foreign key/i);
  });

  it("enforces one active application per candidate-job pair", async () => {
    const existing = await ownerPool.query(
      "select organization_id, candidate_id, job_id from applications where status = 'active' limit 1",
    );
    const row = existing.rows[0];
    await expect(
      ownerPool.query(
        "insert into applications (organization_id, candidate_id, job_id, status) values ($1, $2, $3, 'active')",
        [row.organization_id, row.candidate_id, row.job_id],
      ),
    ).rejects.toThrow(/applications_active_pair_uq|duplicate key/i);
  });
});
