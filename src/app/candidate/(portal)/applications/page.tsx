import Link from "next/link";
import { redirect } from "next/navigation";
import { WithdrawApplicationButton } from "@/components/withdraw-application-button";
import { Badge, ButtonLink, Card, CardContent, EmptyState, PageHeader, TableWrap, Td, Th } from "@/components/ui";
import { getSessionUser } from "@/server/auth/auth";
import { requireCandidate } from "@/server/auth/guards";
import { getCandidatePortalOverview } from "@/server/services/portal-service";
import { formatDate, stageBadgeClass, stageLabel, statusBadgeClass } from "@/lib/utils";

export const metadata = { title: "My applications" };

export default async function CandidateApplicationsPage() {
  const session = await getSessionUser();
  if (!session) redirect("/candidate/login");
  const ctx = await requireCandidate();
  const overview = await getCandidatePortalOverview(ctx.session);

  return (
    <>
      <PageHeader
        title="My applications"
        description="Every application you submitted, with its current stage. Recruiter-only notes and AI assessments are never shown here."
        actions={<ButtonLink href="/careers/jobs" variant="primary">Browse open roles</ButtonLink>}
      />
      {overview.applications.length === 0 ? (
        <Card>
          <CardContent>
            <EmptyState title="No applications yet" description="Find a role and apply with your profile and resume." action={<ButtonLink href="/careers/jobs" variant="primary">Browse jobs</ButtonLink>} />
          </CardContent>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <CardContent className="p-0">
            <TableWrap className="border-0">
              <thead>
                <tr>
                  <Th>Role</Th>
                  <Th>Organization</Th>
                  <Th>Applied</Th>
                  <Th>Stage</Th>
                  <Th>Status</Th>
                  <Th className="text-right">Actions</Th>
                </tr>
              </thead>
              <tbody>
                {overview.applications.map((app) => {
                  const canWithdraw = app.status === "active";
                  return (
                    <tr key={app.id}>
                      <Td>
                        <Link href={`/careers/jobs/${app.jobSlug}`} className="font-medium hover:underline">{app.jobTitle}</Link>
                        {app.jobLocation ? <p className="mt-0.5 text-xs text-muted-foreground">{app.jobLocation}</p> : null}
                      </Td>
                      <Td>{app.organizationName}</Td>
                      <Td className="whitespace-nowrap text-muted-foreground">{formatDate(app.appliedAt)}</Td>
                      <Td><Badge className={stageBadgeClass(app.currentStage)}>{stageLabel(app.currentStage)}</Badge></Td>
                      <Td><Badge className={statusBadgeClass(app.status)}>{app.status}</Badge></Td>
                      <Td className="text-right">
                        {canWithdraw ? <WithdrawApplicationButton applicationId={app.id} /> : <span className="text-xs text-muted-foreground">—</span>}
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </TableWrap>
          </CardContent>
        </Card>
      )}
    </>
  );
}
