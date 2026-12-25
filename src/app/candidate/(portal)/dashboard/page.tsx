import Link from "next/link";
import { redirect } from "next/navigation";
import { CalendarDays, FileText, UserRound } from "lucide-react";
import { Badge, ButtonLink, Card, CardContent, CardHeader, CardTitle, EmptyState, PageHeader, StatCard } from "@/components/ui";
import { getSessionUser } from "@/server/auth/auth";
import { requireCandidate } from "@/server/auth/guards";
import { getCandidatePortalOverview } from "@/server/services/portal-service";
import { currentTimeMs, formatDate, formatDateTime, stageBadgeClass, stageLabel, statusBadgeClass } from "@/lib/utils";

export const metadata = { title: "Candidate dashboard" };

export default async function CandidateDashboardPage() {
  const session = await getSessionUser();
  if (!session) redirect("/candidate/login");
  const ctx = await requireCandidate();
  const overview = await getCandidatePortalOverview(ctx.session);
  const activeApps = overview.applications.filter((a) => a.status === "active").length;
  const upcoming = overview.upcomingInterviews.filter((i) => new Date(i.scheduledStart).getTime() > currentTimeMs());

  return (
    <>
      <PageHeader
        title={`Welcome, ${overview.profiles[0]?.fullName.split(" ")[0] ?? "candidate"}`}
        description="Track your applications, interviews and resumes across hiring organizations."
        actions={<ButtonLink href="/careers/jobs" variant="primary">Browse open roles</ButtonLink>}
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Applications" value={overview.applications.length} icon={<FileText className="h-4 w-4" />} />
        <StatCard label="Active applications" value={activeApps} />
        <StatCard label="Upcoming interviews" value={upcoming.length} icon={<CalendarDays className="h-4 w-4" />} />
        <StatCard label="Resumes on file" value={overview.resumes.length} />
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>Your applications</CardTitle>
            <p className="text-xs text-muted-foreground">Recent applications and their current stage.</p>
          </CardHeader>
          <CardContent className="space-y-3">
            {overview.applications.length === 0 ? (
              <EmptyState
                icon={<FileText className="h-5 w-5" />}
                title="No applications yet"
                description="Browse open roles and submit your first application."
                action={<ButtonLink href="/careers/jobs" variant="primary">Find a role</ButtonLink>}
              />
            ) : (
              overview.applications.slice(0, 6).map((app) => (
                <div key={app.id} className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-border p-3">
                  <div className="min-w-0">
                    <Link href={`/careers/jobs/${app.jobSlug}`} className="text-sm font-medium hover:underline">
                      {app.jobTitle}
                    </Link>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {app.organizationName}{app.jobLocation ? ` · ${app.jobLocation}` : ""} · Applied {formatDate(app.appliedAt)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge className={stageBadgeClass(app.currentStage)}>{stageLabel(app.currentStage)}</Badge>
                    <Badge className={statusBadgeClass(app.status)}>{app.status}</Badge>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle>Upcoming interviews</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {upcoming.length === 0 ? (
                <p className="text-sm text-muted-foreground">No interviews scheduled yet.</p>
              ) : (
                upcoming.slice(0, 4).map((i) => (
                  <div key={i.id} className="rounded-md border border-border p-3 text-sm">
                    <p className="font-medium">{i.jobTitle}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {i.interviewType.replace(/_/g, " ")} · {formatDateTime(i.scheduledStart)} ({i.timezone})
                    </p>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Profiles</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-sm">
              {overview.profiles.map((p) => (
                <div key={p.id} className="rounded-md border border-border p-3">
                  <p className="font-medium">{p.organizationName}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{p.fullName}{p.headline ? ` · ${p.headline}` : ""}</p>
                </div>
              ))}
              <ButtonLink href="/candidate/profile" variant="outline" size="sm">
                <UserRound className="h-3.5 w-3.5" /> Manage profile & resumes
              </ButtonLink>
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
