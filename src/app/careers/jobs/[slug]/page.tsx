import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Building2, CalendarClock, MapPin, Wallet } from "lucide-react";
import { ApplyPanel } from "@/components/apply-panel";
import { Badge, Card, CardContent, CardHeader, CardTitle } from "@/components/ui";
import { formatDateTime, formatSalary, stageLabel } from "@/lib/utils";
import { getSessionUser } from "@/server/auth/auth";
import { getPublishedJobBySlug } from "@/server/services/jobs-service";
import { getCandidateProfileForOrg, getCandidateResumeForSession } from "@/server/services/portal-service";

export const dynamic = "force-dynamic";

export default async function PublicJobPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const found = await getPublishedJobBySlug(slug);
  if (!found) notFound();
  const { job, organization } = found;
  const session = await getSessionUser();
  const profile = session ? await getCandidateProfileForOrg(session, organization.id) : null;
  const resumes = session && profile ? await getCandidateResumeForSession(session, profile.id) : [];

  // The service exposes organization.id; rebuild public shape including id for the apply panel.
  const salary = formatSalary(job.salaryMin, job.salaryMax);
  const orgId = organization.id;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <Link href="/careers/jobs" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> All open roles
      </Link>

      <div className="mt-4 grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="space-y-5">
          <div className="rounded-lg border border-border bg-card p-5 sm:p-6">
            <div className="flex flex-wrap gap-1.5">
              <Badge>{job.workplaceType}</Badge>
              <Badge>{stageLabel(job.employmentType)}</Badge>
              {job.department ? <Badge>{job.department}</Badge> : null}
            </div>
            <h1 className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">{job.title}</h1>
            <p className="mt-1.5 inline-flex items-center gap-1.5 text-sm text-muted-foreground">
              <Building2 className="h-4 w-4" /> {organization.name}
              {organization.industry ? ` · ${organization.industry}` : ""}
            </p>
            <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground">
              {job.location ? (
                <div className="inline-flex items-center gap-1.5"><MapPin className="h-4 w-4" /><dt className="sr-only">Location</dt><dd>{job.location}</dd></div>
              ) : null}
              {job.minExperience !== null || job.maxExperience !== null ? (
                <div><dt className="sr-only">Experience</dt><dd>{job.minExperience ? Number(job.minExperience) : 0}–{job.maxExperience ? Number(job.maxExperience) : "any"} years experience</dd></div>
              ) : null}
              {salary ? (
                <div className="inline-flex items-center gap-1.5"><Wallet className="h-4 w-4" /><dt className="sr-only">Salary</dt><dd>{salary}</dd></div>
              ) : null}
              {job.deadline ? (
                <div className="inline-flex items-center gap-1.5"><CalendarClock className="h-4 w-4" /><dt className="sr-only">Deadline</dt><dd>Apply by {formatDateTime(job.deadline)}</dd></div>
              ) : null}
            </dl>
          </div>

          <Card>
            <CardHeader><CardTitle>About the role</CardTitle></CardHeader>
            <CardContent>
              <p className="whitespace-pre-line text-sm leading-7 text-foreground/90">{job.description}</p>
            </CardContent>
          </Card>

          {job.responsibilities.length > 0 ? (
            <Card>
              <CardHeader><CardTitle>Responsibilities</CardTitle></CardHeader>
              <CardContent>
                <ul className="list-disc space-y-1.5 pl-5 text-sm leading-6 text-foreground/90">
                  {job.responsibilities.map((r, i) => <li key={i}>{r}</li>)}
                </ul>
              </CardContent>
            </Card>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <Card>
              <CardHeader><CardTitle>Required skills</CardTitle></CardHeader>
              <CardContent className="flex flex-wrap gap-1.5">
                {job.requiredSkills.length > 0 ? job.requiredSkills.map((s) => <Badge key={s} className="border-border bg-muted text-foreground">{s}</Badge>) : <span className="text-sm text-muted-foreground">Not specified</span>}
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle>Preferred skills</CardTitle></CardHeader>
              <CardContent className="flex flex-wrap gap-1.5">
                {job.preferredSkills.length > 0 ? job.preferredSkills.map((s) => <Badge key={s} className="border-border bg-muted text-foreground">{s}</Badge>) : <span className="text-sm text-muted-foreground">Not specified</span>}
              </CardContent>
            </Card>
          </div>

          {job.educationRequirements.length > 0 ? (
            <Card>
              <CardHeader><CardTitle>Education</CardTitle></CardHeader>
              <CardContent>
                <ul className="list-disc space-y-1 pl-5 text-sm leading-6 text-foreground/90">
                  {job.educationRequirements.map((e, i) => <li key={i}>{e}</li>)}
                </ul>
              </CardContent>
            </Card>
          ) : null}
        </div>

        <aside className="lg:sticky lg:top-6 lg:self-start">
          <Card>
            <CardHeader>
              <CardTitle>Apply for this role</CardTitle>
              <p className="text-xs text-muted-foreground">
                {job.openings} opening{job.openings === 1 ? "" : "s"} · {job.workplaceType}
                {job.publishedAt ? ` · Published ${formatDateTime(job.publishedAt)}` : ""}
              </p>
            </CardHeader>
            <CardContent>
              <ApplyPanel
                job={{ id: job.id, title: job.title, organizationId: orgId, organizationName: organization.name }}
                signedIn={Boolean(session)}
                sessionName={session?.name}
                profileId={profile?.id ?? null}
                resumes={resumes.map((r) => ({
                  id: r.id,
                  originalFilename: r.originalFilename,
                  parsingStatus: r.parsingStatus,
                  fileSize: r.fileSize,
                  createdAt: r.createdAt,
                }))}
                nextUrl={`/careers/jobs/${slug}`}
              />
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  );
}
