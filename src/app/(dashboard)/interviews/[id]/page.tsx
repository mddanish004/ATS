import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { InterviewActions } from "@/components/interview-actions";
import { Alert, Badge, Card, CardContent, CardHeader, CardTitle, PageHeader } from "@/components/ui";
import { requireStaffPage } from "@/server/auth/page-guards";
import { can } from "@/server/auth/permissions";
import { isAppError } from "@/lib/errors";
import { getInterviewDetails } from "@/server/services/interview-service";
import { formatDateTime, stageLabel, statusBadgeClass } from "@/lib/utils";

export default async function InterviewDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const staff = await requireStaffPage("view_candidates");
  const { id } = await params;
  let details;
  try {
    details = await getInterviewDetails(staff, id);
  } catch (err) {
    if (isAppError(err) && err.code === "RESOURCE_NOT_FOUND") notFound();
    throw err;
  }
  const i = details.interview;
  const canSchedule = can(staff.role, "schedule_interviews");
  const canFeedback = can(staff.role, "submit_feedback");

  return (
    <>
      <Link href="/interviews" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Interviews
      </Link>
      <PageHeader
        title={`${stageLabel(i.interviewType)} interview`}
        description={`${details.candidate?.fullName ?? "Candidate"} · ${details.job.title} · ${formatDateTime(i.scheduledStart)} – ${formatDateTime(i.scheduledEnd)} (${i.timezone})`}
        actions={<Badge className={statusBadgeClass(i.status)}>{i.status}</Badge>}
      />

      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle>Interview details</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              <dl className="grid gap-3 sm:grid-cols-2">
                <div><dt className="text-xs text-muted-foreground">Candidate</dt><dd className="mt-0.5"><Link href={`/candidates/${details.application.candidateId}`} className="font-medium hover:underline">{details.candidate?.fullName ?? "—"}</Link></dd></div>
                <div><dt className="text-xs text-muted-foreground">Job</dt><dd className="mt-0.5"><Link href={`/jobs/${details.job.id}`} className="font-medium hover:underline">{details.job.title}</Link></dd></div>
                <div><dt className="text-xs text-muted-foreground">Interviewer</dt><dd className="mt-0.5 font-medium">{details.interviewer?.fullName ?? "—"}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Meeting URL</dt><dd className="mt-0.5 break-all">{i.meetingUrl ? <a href={i.meetingUrl} target="_blank" rel="noreferrer noopener" className="underline">{i.meetingUrl}</a> : "—"}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Calendar event</dt><dd className="mt-0.5 font-mono text-xs">{i.calendarEventId ?? "Not created yet (requires approval)"}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Application stage</dt><dd className="mt-0.5"><Badge>{stageLabel(details.application.currentStage)}</Badge></dd></div>
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Feedback ({details.feedback.length})</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {details.feedback.length === 0 ? (
                <p className="text-sm text-muted-foreground">No feedback submitted yet. Interviewers can submit structured feedback below; summaries never decide whether to hire.</p>
              ) : (
                details.feedback.map((f) => (
                  <div key={f.id} className="rounded-md border border-border p-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium">{f.interviewerName ?? "Interviewer"}</span>
                      <Badge>{f.rating ? `${f.rating}/5` : "No rating"} · {formatDateTime(f.submittedAt)}</Badge>
                    </div>
                    <p className="mt-2 leading-6">{f.feedback}</p>
                    {f.strengths.length > 0 ? <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-400">Strengths: {f.strengths.join(", ")}</p> : null}
                    {f.concerns.length > 0 ? <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">Concerns: {f.concerns.join(", ")}</p> : null}
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>AI feedback summary</CardTitle>
              <p className="text-xs text-muted-foreground">Evidence-based themes; never a hiring decision.</p>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {!details.summary ? (
                <p className="text-muted-foreground">No summary generated yet. Submit feedback, then use “Summarize feedback”.</p>
              ) : (
                <>
                  <p className="leading-6">{details.summary.summary}</p>
                  {details.summary.strengths.length > 0 ? <div><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Strengths</p><ul className="mt-1 list-disc pl-5">{details.summary.strengths.map((s, idx) => <li key={idx}>{s}</li>)}</ul></div> : null}
                  {details.summary.concerns.length > 0 ? <div><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Concerns</p><ul className="mt-1 list-disc pl-5">{details.summary.concerns.map((s, idx) => <li key={idx}>{s}</li>)}</ul></div> : null}
                  {details.summary.conflictingObservations.length > 0 ? <Alert variant="warning"><ul className="space-y-1">{details.summary.conflictingObservations.map((s, idx) => <li key={idx}>• {s}</li>)}</ul></Alert> : null}
                  {details.summary.followUpQuestions.length > 0 ? <div><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Follow-up questions</p><ul className="mt-1 list-disc pl-5">{details.summary.followUpQuestions.map((s, idx) => <li key={idx}>{s}</li>)}</ul></div> : null}
                </>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle>Actions</CardTitle></CardHeader>
            <CardContent>
              <InterviewActions interviewId={id} status={i.status} canSchedule={canSchedule} canFeedback={canFeedback} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Interview question kit</CardTitle>
              <p className="text-xs text-muted-foreground">{details.kit ? `Generated ${formatDateTime(details.kit.createdAt)} · ${details.kit.modelVersion}` : "Job-related questions and rubric"}</p>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              {!details.kit ? (
                <p className="text-muted-foreground">No kit generated yet.</p>
              ) : (
                <>
                  <ol className="list-decimal space-y-3 pl-5">
                    {details.kit.questions.map((q, idx) => (
                      <li key={idx}>
                        <p className="font-medium">{q.question}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">{q.category.replace("_", " ")} · Look for: {q.what_to_look_for}</p>
                      </li>
                    ))}
                  </ol>
                  {details.kit.evaluationRubric.length > 0 ? (
                    <div className="border-t border-border pt-3">
                      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Evaluation rubric</p>
                      <ul className="mt-1.5 space-y-1.5">
                        {details.kit.evaluationRubric.map((r, idx) => (
                          <li key={idx}><span className="font-medium">{r.area}</span> — <span className="text-muted-foreground">{r.guidance}</span></li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
