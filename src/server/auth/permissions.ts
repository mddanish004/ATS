import type { StaffRole } from "@/db/schema";
import { errors } from "@/lib/errors";

export type Permission =
  | "manage_users"
  | "manage_org"
  | "configure_integrations"
  | "create_jobs"
  | "view_jobs"
  | "view_candidates"
  | "manage_applications"
  | "review_matches"
  | "schedule_interviews"
  | "submit_feedback"
  | "use_copilot"
  | "view_analytics"
  | "manage_workflows"
  | "decide_approvals"
  | "manage_templates"
  | "view_audit";

const PERMISSIONS: Record<StaffRole, readonly Permission[]> = {
  admin: [
    "manage_users",
    "manage_org",
    "configure_integrations",
    "create_jobs",
    "view_jobs",
    "view_candidates",
    "manage_applications",
    "review_matches",
    "schedule_interviews",
    "submit_feedback",
    "use_copilot",
    "view_analytics",
    "manage_workflows",
    "decide_approvals",
    "manage_templates",
    "view_audit",
  ],
  recruiter: [
    "create_jobs",
    "view_jobs",
    "view_candidates",
    "manage_applications",
    "review_matches",
    "schedule_interviews",
    "submit_feedback",
    "use_copilot",
    "view_analytics",
    "manage_workflows",
    "decide_approvals",
    "manage_templates",
    "view_audit",
  ],
  hiring_manager: [
    "view_jobs",
    "view_candidates",
    "review_matches",
    "schedule_interviews",
    "submit_feedback",
    "use_copilot",
    "view_analytics",
  ],
};

export function can(role: StaffRole, permission: Permission): boolean {
  return PERMISSIONS[role].includes(permission);
}

export function assertCan(role: StaffRole, permission: Permission): void {
  if (!can(role, permission)) {
    throw errors.forbidden(`Your role (${role.replace("_", " ")}) is not permitted to do this`);
  }
}

export function isHiringManagerScoped(role: StaffRole): boolean {
  return role === "hiring_manager";
}
