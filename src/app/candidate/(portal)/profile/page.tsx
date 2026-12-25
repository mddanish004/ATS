import { redirect } from "next/navigation";
import { CandidateProfileEditor } from "@/components/candidate-profile-editor";
import { Alert, Card, CardContent, CardHeader, CardTitle, PageHeader } from "@/components/ui";
import { getSessionUser } from "@/server/auth/auth";
import { requireCandidate } from "@/server/auth/guards";
import { getCandidateProfilesForSession, getCandidateResumeForSession } from "@/server/services/portal-service";

export const metadata = { title: "Profile & resumes" };

export default async function CandidateProfilePage() {
  const session = await getSessionUser();
  if (!session) redirect("/candidate/login");
  const ctx = await requireCandidate();
  const profiles = await getCandidateProfilesForSession(ctx.session);
  const profilesWithResumes = await Promise.all(
    profiles.map(async (profile) => ({
      profile,
      resumes: await getCandidateResumeForSession(ctx.session, profile.id),
    })),
  );

  return (
    <>
      <PageHeader
        title="Profile & resumes"
        description="Keep your candidate profiles and resumes up to date. Resume replacements preserve document history."
      />
      <Alert variant="info">
        Your data is stored per hiring organization. To correct or delete your data, update your profile here or contact the
        organization&apos;s recruiter. Consent is recorded with its policy version and timestamp.
      </Alert>
      <div className="space-y-5">
        {profilesWithResumes.map(({ profile, resumes }) => {
          return (
            <Card key={profile.id}>
              <CardHeader>
                <CardTitle>{profile.organizationName}</CardTitle>
                <p className="text-xs text-muted-foreground">Candidate profile and resume history for this organization.</p>
              </CardHeader>
              <CardContent>
                <CandidateProfileEditor
                  profile={{
                    id: profile.id,
                    organizationName: profile.organizationName,
                    fullName: profile.fullName,
                    email: profile.email,
                    phone: profile.phone,
                    location: profile.location,
                    headline: profile.headline,
                    summary: profile.summary,
                    skills: profile.skills,
                    consentStatus: profile.consentStatus,
                    consentVersion: profile.consentVersion,
                    consentedAt: profile.consentedAt,
                  }}
                  resumes={resumes.map((r) => ({
                    id: r.id,
                    originalFilename: r.originalFilename,
                    parsingStatus: r.parsingStatus,
                    fileSize: r.fileSize,
                    createdAt: r.createdAt,
                    errorMessage: r.errorMessage,
                  }))}
                />
              </CardContent>
            </Card>
          );
        })}
      </div>
    </>
  );
}
