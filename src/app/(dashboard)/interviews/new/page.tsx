import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { ScheduleInterviewForm } from "@/components/interview-actions";
import { PageHeader } from "@/components/ui";
import { requireStaffPage } from "@/server/auth/page-guards";
import { listAssignableStaff } from "@/server/services/auth-service";
import { listApplications } from "@/server/services/applications-service";

export const metadata = { title: "Schedule interview" };

export default async function NewInterviewPage() {
  const staff = await requireStaffPage("schedule_interviews");
  const [apps, members] = await Promise.all([
    listApplications(staff, { page: 1, pageSize: 100, status: "active" }),
    listAssignableStaff(staff),
  ]);
  return (
    <>
      <Link href="/interviews" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Interviews
      </Link>
      <PageHeader title="Schedule interview" description="Pick an active application, interviewer and time. Approval requests for the calendar invite and candidate email follow automatically." />
      <ScheduleInterviewForm
        applications={apps.items.map((a) => ({
          id: a.id,
          label: `${a.candidateName} — ${a.jobTitle} (${a.currentStage.replace(/_/g, " ")})`,
        }))}
        interviewers={members.map((m) => ({ id: m.id, fullName: m.fullName, role: m.role }))}
      />
    </>
  );
}
