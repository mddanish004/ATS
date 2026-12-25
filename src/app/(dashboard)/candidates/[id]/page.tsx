import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Bot, FileText, Mail, MapPin, Phone } from "lucide-react";
import {
  CandidateAiActions,
  CandidateStageMover,
  ResumeDownloadButton,
} from "@/components/candidate-actions";
import {
  Alert,
  Badge,
  ButtonLink,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  PageHeader,
} from "@/components/ui";
import { requireStaffPage } from "@/server/auth/page-guards";
import { can } from "@/server/auth/permissions";
import { isAppError } from "@/lib/errors";
import { getCandidateDetails, getCandidateTimeline } from "@/server/services/candidates-service";
import { getLatestScreeningSummary } from "@/agents/screening";
import {
  formatBytes,
  formatDate,
  formatDateTime,
  formatRelative,
  scoreBadgeClass,
  stageBadgeClass,
  stageLabel,
  statusBadgeClass,
} from "@/lib/utils";

export default async function CandidateDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const staff = await requireStaffPage("view_candidates");
  const { id } = await params;
  let details;
  try {
    details = await getCandidateDetails(staff, id);
  } catch (err) {
    if (isAppError(err) && err.code === "RESOURCE_NOT_FOUND") notFound();
    throw err;
  }
  const timeline = await getCandidateTimeline(staff, id);
  const latestApp = details.applications[0] ?? null;
  const latestMatch = details.matches[0] ?? null;
  const screening = latestApp ? await getLatestScreeningSummary(staff, latestApp.id) : null;
  const parsed = details.candidate.profileData as {
    parsed?: { links?: Array<{ label: string | null; url: string }>; certifications?: Array<{ name: string; year: string | null }>; projects?: Array<{ name: string; description: string | null }> };
  };
  const canManage = can(staff.role, "manage_applications");
  const canScreen = can(staff.role, "review_matches");

  return (
    <>
      <Link href="/candidates" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Candidates
      </Link>
      <PageHeader
        title={details.candidate.fullName}
        description={[details.candidate.headline, details.candidate.location].filter(Boolean).join(" · ") || "Candidate profile"}
        actions={
          canManage ? (
            <ButtonLink href={`/applications`} variant="outline">Open pipeline</ButtonLink>
          ) : null
        }
      />

      <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        <a href={`mailto:${details.candidate.email}`} className="inline-flex items-center gap-1.5 hover:text-foreground"><Mail className="h-4 w-4" />{details.candidate.email}</a>
        {details.candidate.phone ? <span className="inline-flex items-center gap-1.5"><Phone className="h-4 w-4" />{details.candidate.phone}</span> : null}
        {details.candidate.location ? <span className="inline-flex items-center gap-1.5"><MapPin className="h-4 w-4" />{details.candidate.location}</span> : null}
        <span>· Added {formatDate(details.candidate.createdAt)}</span>
        <span>· {details.candidate.totalExperienceYears ? `${Number(details.candidate.totalExperienceYears)} years experience` : "Experience not stated"}</span>
      </div>

      <CandidateAiActions
        candidateId={id}
        latestApplicationId={latestApp?.id ?? null}
        canScreen={canScreen}
      />

      <div className="grid gap-5 lg:grid-cols-[1.5fr_1fr]">
        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle>Profile summary</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              <p className="leading-6 text-foreground/90">{details.candidate.summary ?? "No summary provided."}</p>
              {details.skills.length > 0 ? (
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Skills & evidence</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {details.skills.map((s) => (
                      <Badge key={s.id} className="border-border bg-muted text-foreground" title={s.evidence ?? undefined}>
                        {s.skillName}{s.confidence ? ` · ${Math.round(Number(s.confidence) * 100)}%` : ""}
                      </Badge>
                    ))}
                  </div>
                </div>
              ) : null}
              {parsed.parsed?.links && parsed.parsed.links.length > 0 ? (
                <div className="flex flex-wrap gap-3 text-xs">
                  {parsed.parsed.links.map((l, i) => (
                    <a key={i} href={l.url} target="_blank" rel="noreferrer noopener" className="font-medium text-foreground underline">{l.label ?? "Link"}</a>
                  ))}
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Work experience</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              {details.experiences.length === 0 ? (
                <p className="text-sm text-muted-foreground">No work experience parsed yet.</p>
              ) : (
                details.experiences.map((e) => (
                  <div key={e.id} className="border-l-2 border-border pl-3">
                    <p className="text-sm font-medium">{e.jobTitle} · {e.companyName}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{e.startDate ?? "?"} – {e.endDate ?? "Present"}{e.isCurrent ? " · Current" : ""}</p>
                    {e.description ? <p className="mt-1.5 text-sm leading-6 text-foreground/80">{e.description}</p> : null}
                  </div>
                ))
              )}
              {details.education.length > 0 ? (
                <div className="border-t border-border pt-3">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Education</p>
                  {details.education.map((edu) => (
                    <p key={edu.id} className="mt-1.5 text-sm">
                      {[edu.degree, edu.fieldOfStudy, edu.institution].filter(Boolean).join(" · ")}
                      <span className="text-muted-foreground"> ({edu.startDate ?? "?"} – {edu.endDate ?? "?"})</span>
                    </p>
                  ))}
                </div>
              ) : null}
              {parsed.parsed?.certifications && parsed.parsed.certifications.length > 0 ? (
                <div className="border-t border-border pt-3">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Certifications</p>
                  <ul className="mt-1 list-disc pl-5 text-sm">
                    {parsed.parsed.certifications.map((c, i) => <li key={i}>{c.name}{c.year ? ` (${c.year})` : ""}</li>)}
                  </ul>
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Explainable match</CardTitle>
              <p className="text-xs text-muted-foreground">Deterministic scoring from stored resume evidence. A recommendation for human review only — never an automatic rejection or advancement.</p>
            </CardHeader>
            <CardContent className="space-y-4">
              {!latestMatch ? (
                <p className="text-sm text-muted-foreground">No match generated yet.</p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-2xl font-semibold tabular-nums">{Number(latestMatch.overallScore).toFixed(1)}<span className="text-sm font-normal text-muted-foreground">/100</span></span>
                    <Badge className={scoreBadgeClass(latestMatch.overallScore)}>{stageLabel(latestApp?.jobTitle ?? "Match")}</Badge>
                    <span className="text-xs text-muted-foreground">Model {latestMatch.modelVersion} · {formatDateTime(latestMatch.generatedAt)}</span>
                  </div>
                  <p className="text-sm leading-6">{latestMatch.explanations.summary}</p>
                  <div className="grid gap-2 sm:grid-cols-5">
                    {Object.entries(latestMatch.dimensionScores).map(([k, v]) => (
                      <div key={k} className="rounded-md border border-border p-2.5">
                        <p className="text-[11px] text-muted-foreground">{stageLabel(k)}</p>
                        <p className="mt-1 text-sm font-semibold tabular-nums">{Number(v).toFixed(0)}</p>
                        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary/80" style={{ width: `${Math.min(100, Number(v))}%` }} /></div>
                      </div>
                    ))}
                  </div>
                  {latestMatch.matchedSkills.length > 0 ? (
                    <div>
                      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Matched skills</p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {latestMatch.matchedSkills.map((s) => <Badge key={s} className="border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300">{s}</Badge>)}
                      </div>
                    </div>
                  ) : null}
                  {latestMatch.explanations.evidence.length > 0 ? (
                    <div className="space-y-2">
                      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Evidence</p>
                      {latestMatch.explanations.evidence.slice(0, 12).map((e, i) => (
                        <div key={i} className="rounded-md border border-border p-3 text-sm">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-medium">{e.requirement}</span>
                            <Badge>{e.assessment}</Badge>
                          </div>
                          <p className="mt-1.5 text-xs leading-5 text-muted-foreground">{e.resume_evidence}</p>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {latestMatch.explanations.limitations.length > 0 ? (
                    <Alert variant="warning">
                      <ul className="space-y-1">
                        {latestMatch.explanations.limitations.map((l, i) => <li key={i}>• {l}</li>)}
                      </ul>
                    </Alert>
                  ) : null}
                </>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5"><Bot className="h-4 w-4" /> AI screening summary</CardTitle>
              <p className="text-xs text-muted-foreground">Factual resume evidence is kept separate from interpretation. No protected characteristics are inferred.</p>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {!screening ? (
                <p className="text-muted-foreground">No screening summary generated yet. Use “Generate screening summary” above.</p>
              ) : (
                <>
                  <p className="leading-6">{screening.summary}</p>
                  {screening.relevant_experience.length > 0 ? (
                    <div>
                      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Relevant experience</p>
                      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
                        {screening.relevant_experience.map((e, i) => <li key={i}>{e}</li>)}
                      </ul>
                    </div>
                  ) : null}
                  {screening.questions_for_review.length > 0 ? (
                    <div>
                      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Questions for review</p>
                      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
                        {screening.questions_for_review.map((q, i) => <li key={i}>{q}</li>)}
                      </ul>
                    </div>
                  ) : null}
                  {screening.concerns_requiring_verification.length > 0 ? (
                    <div>
                      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Concerns to verify</p>
                      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
                        {screening.concerns_requiring_verification.map((c, i) => <li key={i}>{c}</li>)}
                      </ul>
                    </div>
                  ) : null}
                  <p className="text-xs text-muted-foreground">{screening.factual_evidence_note}</p>
                </>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle>Applications ({details.applications.length})</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {details.applications.length === 0 ? (
                <p className="text-sm text-muted-foreground">No applications yet.</p>
              ) : (
                details.applications.map((app) => (
                  <div key={app.id} className="rounded-md border border-border p-3 text-sm">
                    <div className="flex items-start justify-between gap-2">
                      <Link href={`/jobs/${app.jobId}`} className="font-medium hover:underline">{app.jobTitle}</Link>
                      <Badge className={stageBadgeClass(app.currentStage)}>{stageLabel(app.currentStage)}</Badge>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Applied {formatDate(app.appliedAt)} · <Badge className={statusBadgeClass(app.status)}>{app.status}</Badge>
                      {app.overallScore ? ` · Match ${Number(app.overallScore).toFixed(1)}` : ""}
                    </p>
                  </div>
                ))
              )}
              {canManage && details.applications.length > 0 ? (
                <div className="border-t border-border pt-3">
                  <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Move stage</p>
                  <CandidateStageMover
                    applications={details.applications.map((a) => ({
                      id: a.id,
                      jobTitle: a.jobTitle,
                      currentStage: a.currentStage,
                      status: a.status,
                    }))}
                  />
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Resumes ({details.documents.length})</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {details.documents.length === 0 ? (
                <p className="text-sm text-muted-foreground">No resume documents uploaded.</p>
              ) : (
                details.documents.map((doc) => (
                  <div key={doc.id} className="rounded-md border border-border p-3 text-sm">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 truncate font-medium"><FileText className="h-4 w-4 shrink-0" />{doc.originalFilename}</p>
                        <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          <Badge className={statusBadgeClass(doc.parsingStatus)}>{doc.parsingStatus.replace(/_/g, " ")}</Badge>
                          {formatBytes(doc.fileSize)} · {formatDate(doc.createdAt)}
                        </p>
                        {doc.parserVersion ? <p className="mt-1 text-[11px] text-muted-foreground">Parser {doc.parserVersion}</p> : null}
                        {doc.errorMessage ? <p className="mt-1 text-xs text-destructive">{doc.errorMessage}</p> : null}
                      </div>
                      {doc.parsingStatus !== "pending_upload" && doc.parsingStatus !== "rejected" ? (
                        <ResumeDownloadButton candidateId={id} documentId={doc.id} />
                      ) : null}
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Interviews ({details.interviews.length})</CardTitle></CardHeader>
            <CardContent className="space-y-2.5 text-sm">
              {details.interviews.length === 0 ? (
                <p className="text-muted-foreground">No interviews scheduled.</p>
              ) : (
                details.interviews.map((i) => (
                  <Link key={i.id} href={`/interviews/${i.id}`} className="block rounded-md border border-border p-3 hover:bg-muted/40">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{stageLabel(i.interviewType)}</span>
                      <Badge className={statusBadgeClass(i.status)}>{i.status}</Badge>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{formatDateTime(i.scheduledStart)} · {i.interviewerName ?? "Interviewer"}</p>
                  </Link>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Communications ({details.communications.length})</CardTitle></CardHeader>
            <CardContent className="space-y-2.5">
              {details.communications.length === 0 ? (
                <p className="text-sm text-muted-foreground">No communications recorded.</p>
              ) : (
                details.communications.slice(0, 8).map((c) => (
                  <div key={c.id} className="rounded-md border border-border p-3 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">{c.subject ?? "(no subject)"}</span>
                      <Badge className={statusBadgeClass(c.status)}>{c.status}</Badge>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{c.direction} {c.channel} · {c.provider ?? "draft"} · {formatRelative(c.createdAt)}</p>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Activity timeline</CardTitle></CardHeader>
            <CardContent>
              {timeline.length === 0 ? (
                <p className="text-sm text-muted-foreground">No activity recorded yet.</p>
              ) : (
                <ol className="space-y-3">
                  {timeline.slice(0, 16).map((event) => (
                    <li key={event.id} className="relative border-l-2 border-border pl-3">
                      <p className="text-sm font-medium">{event.title}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">{event.description}</p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">{formatDateTime(event.timestamp)}</p>
                    </li>
                  ))}
                </ol>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
