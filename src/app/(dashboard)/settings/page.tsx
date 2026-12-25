import { SettingsClient } from "@/components/settings-client";
import { PageHeader } from "@/components/ui";
import { requireStaffPage } from "@/server/auth/page-guards";
import {
  listInvitations,
  listStaff,
} from "@/server/services/auth-service";
import { DEFAULT_MATCHING_WEIGHTS } from "@/db/schema";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const staff = await requireStaffPage("manage_org");
  const [users, invitations] = await Promise.all([
    listStaff(staff),
    listInvitations(staff),
  ]);
  const settings = staff.organization.settings ?? {};
  const weights = settings.matchingWeights ?? DEFAULT_MATCHING_WEIGHTS;

  return (
    <>
      <PageHeader
        title="Settings"
        description="Organization profile, team roles, invitations, matching weights and privacy configuration."
      />
      <SettingsClient
        currentUserId={staff.userId}
        org={{
          id: staff.organization.id,
          name: staff.organization.name,
          website: staff.organization.website,
          industry: staff.organization.industry,
          companySize: staff.organization.companySize,
          timezone: staff.organization.timezone,
          retentionDays: settings.retentionDays ?? 365,
          invitationHours: settings.followUp?.invitationHours ?? 48,
          recruiterFollowUpHours: settings.followUp?.recruiterFollowUpHours ?? 72,
          matchingWeights: {
            required_skills: weights.required_skills,
            experience: weights.experience,
            role_relevance: weights.role_relevance,
            preferred_skills: weights.preferred_skills,
            certifications: weights.certifications,
          },
        }}
        users={users.map((u) => ({
          id: u.id,
          email: u.email,
          fullName: u.fullName,
          role: u.role,
          isActive: u.isActive,
          lastLoginAt: u.lastLoginAt ? new Date(u.lastLoginAt).toISOString() : null,
          createdAt: new Date(u.createdAt).toISOString(),
        }))}
        invitations={invitations.map((i) => ({
          id: i.id,
          email: i.email,
          role: i.role,
          expiresAt: new Date(i.expiresAt).toISOString(),
          acceptedAt: i.acceptedAt ? new Date(i.acceptedAt).toISOString() : null,
          revokedAt: i.revokedAt ? new Date(i.revokedAt).toISOString() : null,
          createdAt: new Date(i.createdAt).toISOString(),
        }))}
      />
    </>
  );
}
