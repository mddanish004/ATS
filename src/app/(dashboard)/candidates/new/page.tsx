import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { CandidateForm } from "@/components/candidate-form";
import { PageHeader } from "@/components/ui";
import { requireStaffPage } from "@/server/auth/page-guards";

export const metadata = { title: "Add candidate" };

export default async function NewCandidatePage() {
  const staff = await requireStaffPage("view_candidates");
  if (staff.role === "hiring_manager") {
    return (
      <p className="text-sm text-muted-foreground">Hiring managers cannot add candidate records manually.</p>
    );
  }
  return (
    <>
      <Link href="/candidates" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Candidates
      </Link>
      <PageHeader title="Add candidate" description="Create a candidate record for sourcing or referrals." />
      <CandidateForm />
    </>
  );
}
