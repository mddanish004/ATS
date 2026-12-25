import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { StaffContext } from "@/server/auth/guards";
import {
  listApplications,
  transitionApplicationStage,
} from "@/server/services/applications-service";
import { listJobs } from "@/server/services/jobs-service";
import {
  createApprovalRequest,
  executeApprovedAction,
} from "@/server/services/approvals-service";
import { isAppError } from "@/lib/errors";

const ownerPool = new Pool({ connectionString: process.env.DATABASE_URL_UNPOOLED!, max: 2 });
let org: Record<string, unknown>;
let adminUser: Record<string, string>;
let manager1: Record<string, string>;
let manager2: Record<string, string>;
let adminStaff: StaffContext;
let manager1Staff: StaffContext;
const createdApprovalIds: string[] = [];

function buildStaff(user: Record<string, string>, orgRow: Record<string, unknown>): StaffContext {
  return {
    session: {
      authUserId: String(user.auth_user_id),
      email: String(user.email),
      name: String(user.full_name),
      emailVerified: true,
    },
    authUserId: String(user.auth_user_id),
    email: String(user.email),
    userId: String(user.id),
    organizationId: String(orgRow.id),
    organizationName: String(orgRow.name),
    organizationSlug: String(orgRow.slug),
    role: user.role as StaffContext["role"],
    organization: {
      id: String(orgRow.id),
      name: String(orgRow.name),
      slug: String(orgRow.slug),
      website: null,
      industry: null,
      companySize: null,
      logoKey: null,
      timezone: "UTC",
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    membershipId: String(user.id),
  };
}

beforeAll(async () => {
  const orgRes = await ownerPool.query("select * from organizations where slug = 'acme-technologies'");
  org = orgRes.rows[0];
  const users = await ownerPool.query(
    "select * from users where organization_id = $1 and is_active = true",
    [org.id],
  );
  const byEmail = (email: string) => users.rows.find((u) => u.email === email);
  adminUser = byEmail("admin@acme.test");
  manager1 = byEmail("manager@acme.test");
  manager2 = byEmail("manager2@acme.test");
  adminStaff = buildStaff(adminUser, org);
  manager1Staff = buildStaff(manager1, org);
});

afterAll(async () => {
  if (createdApprovalIds.length > 0) {
    await ownerPool.query("delete from approval_requests where id = any($1::uuid[])", [createdApprovalIds]);
  }
  await ownerPool.end();
});

describe("service-layer tenant scoping and business rules", () => {
  it("scopes hiring managers to jobs assigned to them", async () => {
    const adminJobs = await listJobs(adminStaff, {
      page: 1,
      pageSize: 100,
      status: "all",
      sort: "created_at",
      order: "desc",
    });
    expect(adminJobs.items.length).toBeGreaterThanOrEqual(5);

    const managerJobs = await listJobs(manager1Staff, {
      page: 1,
      pageSize: 100,
      status: "all",
      sort: "created_at",
      order: "desc",
    });
    expect(managerJobs.items.length).toBeGreaterThan(0);
    expect(managerJobs.items.every((j) => j.hiringManagerId === manager1.id)).toBe(true);
    const unassigned = adminJobs.items.filter((j) => j.hiringManagerId !== manager1.id);
    expect(unassigned.length).toBeGreaterThan(0);
    const managerVisibleIds = new Set(managerJobs.items.map((j) => j.id));
    expect(unassigned.some((j) => managerVisibleIds.has(j.id))).toBe(false);
  });

  it("scopes application lists for hiring managers to their own jobs", async () => {
    const results = await listApplications(manager1Staff, {
      page: 1,
      pageSize: 100,
    });
    expect(results.items.length).toBeGreaterThan(0);
    expect(results.items.every((a) => a.hiringManagerId === manager1.id)).toBe(true);

    const adminResults = await listApplications(adminStaff, { page: 1, pageSize: 100 });
    expect(adminResults.items.some((a) => a.hiringManagerId === manager2.id)).toBe(true);
  });

  it("rejects invalid stage transitions and hiring-manager mutations without changing data", async () => {
    const applied = await ownerPool.query(
      `select a.id, a.current_stage, a.organization_id, j.hiring_manager_id
       from applications a join jobs j on j.organization_id = a.organization_id and j.id = a.job_id
       where a.organization_id = $1 and a.status = 'active' and a.current_stage = 'applied'
       limit 1`,
      [org.id],
    );
    expect(applied.rows.length).toBe(1);
    const app = applied.rows[0];

    await expect(
      transitionApplicationStage(adminStaff, app.id, { newStage: "hired" }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    const afterAttempt = await ownerPool.query("select current_stage from applications where id = $1", [app.id]);
    expect(afterAttempt.rows[0].current_stage).toBe("applied");

    const notMine = await ownerPool.query(
      `select a.id
       from applications a join jobs j on j.organization_id = a.organization_id and j.id = a.job_id
       where a.organization_id = $1 and j.hiring_manager_id = $2 and a.status = 'active'
       limit 1`,
      [org.id, manager2.id],
    );
    if (notMine.rows.length === 1) {
      try {
        await transitionApplicationStage(manager1Staff, notMine.rows[0].id, { newStage: "screening" });
        throw new Error("expected forbidden");
      } catch (err) {
        expect(isAppError(err) && err.code === "FORBIDDEN").toBe(true);
      }
    }
  });

  it("rejects execution when approval payload was modified after approval (hash binding)", async () => {
    const applied = await ownerPool.query(
      "select id from applications where organization_id = $1 and status = 'active' limit 1",
      [org.id],
    );
    const applicationId = applied.rows[0].id as string;
    const approval = await createApprovalRequest({
      organizationId: String(org.id),
      actionType: "CHANGE_APPLICATION_STAGE",
      payload: { applicationId, newStage: "screening", reason: "integration test" },
      requestedBy: adminUser.id,
      expiresInHours: 1,
    });
    createdApprovalIds.push(approval.id);

    // Mark approved and tamper with the stored payload as another database actor.
    await ownerPool.query(
      "update approval_requests set status = 'approved', approved_by = $2, approved_at = now(), action_payload = jsonb_set(action_payload, '{newStage}', '\"rejected\"') where id = $1",
      [approval.id, adminUser.id],
    );

    await expect(executeApprovedAction(String(org.id), approval.id, adminUser.id)).rejects.toMatchObject({
      code: "PAYLOAD_HASH_MISMATCH",
    });
    const state = await ownerPool.query("select status from approval_requests where id = $1", [approval.id]);
    expect(state.rows[0].status).toBe("approved");
  });

  it("requires pending status and valid expiry to execute an approval", async () => {
    const application = await ownerPool.query(
      "select id from applications where organization_id = $1 limit 1",
      [org.id],
    );
    const approval = await createApprovalRequest({
      organizationId: String(org.id),
      actionType: "CHANGE_APPLICATION_STAGE",
      payload: { applicationId: application.rows[0].id, newStage: "screening", reason: "expiry test" },
      requestedBy: adminUser.id,
      expiresInHours: 1,
    });
    createdApprovalIds.push(approval.id);

    await expect(executeApprovedAction(String(org.id), approval.id, adminUser.id)).rejects.toMatchObject({
      code: "APPROVAL_REQUIRED",
    });

    await ownerPool.query(
      "update approval_requests set status = 'approved', approved_by = $2, approved_at = now(), expires_at = now() - interval '1 minute' where id = $1",
      [approval.id, adminUser.id],
    );
    await expect(executeApprovedAction(String(org.id), approval.id, adminUser.id)).rejects.toMatchObject({
      code: "APPROVAL_EXPIRED",
    });
  });
});
