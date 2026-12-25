import { describe, expect, it } from "vitest";
import { assertCan, can } from "@/server/auth/permissions";

describe("RBAC permission matrix", () => {
  it("grants administrators all administrative capabilities", () => {
    expect(can("admin", "manage_users")).toBe(true);
    expect(can("admin", "configure_integrations")).toBe(true);
    expect(can("admin", "manage_org")).toBe(true);
    expect(can("admin", "decide_approvals")).toBe(true);
  });

  it("keeps recruiters out of user and integration administration", () => {
    expect(can("recruiter", "manage_users")).toBe(false);
    expect(can("recruiter", "configure_integrations")).toBe(false);
    expect(can("recruiter", "manage_org")).toBe(false);
    expect(can("recruiter", "create_jobs")).toBe(true);
    expect(can("recruiter", "manage_applications")).toBe(true);
    expect(can("recruiter", "decide_approvals")).toBe(true);
  });

  it("limits hiring managers to review and feedback capabilities", () => {
    expect(can("hiring_manager", "view_jobs")).toBe(true);
    expect(can("hiring_manager", "review_matches")).toBe(true);
    expect(can("hiring_manager", "submit_feedback")).toBe(true);
    expect(can("hiring_manager", "use_copilot")).toBe(true);
    expect(can("hiring_manager", "manage_applications")).toBe(false);
    expect(can("hiring_manager", "create_jobs")).toBe(false);
    expect(can("hiring_manager", "decide_approvals")).toBe(false);
    expect(can("hiring_manager", "manage_workflows")).toBe(false);
  });

  it("throws a forbidden AppError when a role is not permitted", () => {
    expect(() => assertCan("hiring_manager", "manage_applications")).toThrowError(/not permitted/i);
    expect(() => assertCan("recruiter", "manage_users")).toThrowError(/not permitted/i);
    expect(() => assertCan("admin", "manage_users")).not.toThrow();
  });
});
