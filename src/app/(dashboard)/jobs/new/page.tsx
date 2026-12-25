import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { JobForm } from "@/components/job-form";
import { PageHeader } from "@/components/ui";
import { requireStaffPage } from "@/server/auth/page-guards";
import { listAssignableStaff } from "@/server/services/auth-service";

export const metadata = { title: "New job" };

export default async function NewJobPage() {
  const staff = await requireStaffPage("create_jobs");
  const members = await listAssignableStaff(staff);
  const hiringManagers = members
    .filter((m) => m.role === "hiring_manager" || m.role === "admin")
    .map((m) => ({ id: m.id, fullName: m.fullName, role: m.role }));

  return (
    <>
      <Link href="/jobs" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Jobs
      </Link>
      <PageHeader
        title="Create a job"
        description="Save a draft first. Publishing requires a description of at least 20 characters; AI suggestions are never auto-published."
      />
      <JobForm hiringManagers={hiringManagers} canEdit />
    </>
  );
}
