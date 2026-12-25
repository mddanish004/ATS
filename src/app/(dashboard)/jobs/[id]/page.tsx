import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { JobForm } from "@/components/job-form";
import { Badge, Card, CardContent, CardHeader, CardTitle, PageHeader, TableWrap, Td, Th } from "@/components/ui";
import { requireStaffPage } from "@/server/auth/page-guards";
import { can } from "@/server/auth/permissions";
import { isAppError } from "@/lib/errors";
import { listAssignableStaff } from "@/server/services/auth-service";
import {
  getJobDetails,
  listJobApplications,
  listJobMatches,
} from "@/server/services/jobs-service";
import { formatDate, formatDateInput, stageBadgeClass, stageLabel, statusBadgeClass } from "@/lib/utils";

export default async function JobDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const staff = await requireStaffPage("view_jobs");
  const { id } = await params;
  let details;
  try {
    details = await getJobDetails(staff, id);
  } catch (err) {
    if (isAppError(err) && err.code === "RESOURCE_NOT_FOUND") notFound();
    throw err;
  }
  const { job, hiringManagerName } = details;
  const canEdit = can(staff.role, "create_jobs");
  const [members, applications, matches] = await Promise.all([
    listAssignableStaff(staff),
    listJobApplications(staff, id, { page: 1, pageSize: 25 }),
    listJobMatches(staff, id).catch(() => []),
  ]);
  const hiringManagers = members
    .filter((m) => m.role === "hiring_manager" || m.role === "admin")
    .map((m) => ({ id: m.id, fullName: m.fullName, role: m.role }));

  return (
    <>
      <Link href="/jobs" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Jobs
      </Link>
      <PageHeader
        title={job.title}
        description={`${job.department ?? "No department"} · ${job.location ?? "No location"} · Hiring manager: ${hiringManagerName ?? "Unassigned"}`}
        actions={<Badge className={statusBadgeClass(job.status)}>{job.status}</Badge>}
      />

      <JobForm
        initial={{
          id: job.id,
          status: job.status,
          title: job.title,
          department: job.department ?? "",
          location: job.location ?? "",
          employmentType: job.employmentType,
          workplaceType: job.workplaceType,
          hiringManagerId: job.hiringManagerId ?? "",
          openings: String(job.openings),
          minExperience: job.minExperience !== null ? String(job.minExperience) : "",
          maxExperience: job.maxExperience !== null ? String(job.maxExperience) : "",
          salaryMin: job.salaryMin !== null ? String(job.salaryMin) : "",
          salaryMax: job.salaryMax !== null ? String(job.salaryMax) : "",
          deadline: formatDateInput(job.deadline),
          description: job.description,
          responsibilities: job.responsibilities.join("\n"),
          requiredSkills: job.requiredSkills.join(", "),
          preferredSkills: job.preferredSkills.join(", "),
          educationRequirements: job.educationRequirements.join(", "),
        }}
        hiringManagers={hiringManagers}
        canEdit={canEdit}
      />

      <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>Applications ({applications.total})</CardTitle>
            <p className="text-xs text-muted-foreground">Candidates who applied to this job.</p>
          </CardHeader>
          <CardContent className="p-0">
            {applications.items.length === 0 ? (
              <p className="px-5 py-6 text-sm text-muted-foreground">No applications yet. Share the public careers link once published.</p>
            ) : (
              <TableWrap className="rounded-none border-0 border-t border-border">
                <thead>
                  <tr>
                    <Th>Candidate</Th>
                    <Th>Stage</Th>
                    <Th>Status</Th>
                    <Th className="text-right">Match</Th>
                  </tr>
                </thead>
                <tbody>
                  {applications.items.map((a) => (
                    <tr key={a.id}>
                      <Td>
                        <Link href={`/candidates/${a.candidateId}`} className="font-medium hover:underline">{a.candidateName}</Link>
                        <p className="mt-0.5 text-xs text-muted-foreground">{formatDate(a.appliedAt)} · {a.source.replace(/_/g, " ")}</p>
                      </Td>
                      <Td><Badge className={stageBadgeClass(a.currentStage)}>{stageLabel(a.currentStage)}</Badge></Td>
                      <Td><Badge className={statusBadgeClass(a.status)}>{a.status}</Badge></Td>
                      <Td className="text-right tabular-nums">{a.overallScore ? Number(a.overallScore).toFixed(1) : "—"}</Td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Ranked matches ({matches.length})</CardTitle>
            <p className="text-xs text-muted-foreground">Explainable resume-evidence scores; never automatic decisions.</p>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {matches.length === 0 ? (
              <p className="text-sm text-muted-foreground">Matches are generated asynchronously when applications arrive.</p>
            ) : (
              (matches as Array<Record<string, unknown>>).slice(0, 10).map((m) => (
                <Link key={String(m.id)} href={`/candidates/${String(m.candidate_id)}`} className="flex items-center justify-between gap-2 rounded-md border border-border p-3 hover:bg-muted/40">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{String(m.candidate_name)}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{stageLabel(String(m.current_stage))}</p>
                  </div>
                  <Badge>{Number(m.overall_score).toFixed(1)}/100</Badge>
                </Link>
              ))
            )}
          </CardContent>
        </Card>
      </div>
      <p className="text-xs text-muted-foreground">
        Created {formatDate(job.createdAt)} · Last updated {formatDate(job.updatedAt)}
      </p>
    </>
  );
}
