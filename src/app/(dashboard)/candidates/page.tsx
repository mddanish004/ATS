import Link from "next/link";
import { Plus, Search, Users } from "lucide-react";
import { Badge, ButtonLink, EmptyState, PageHeader, TableWrap, Td, Th } from "@/components/ui";
import { requireStaffPage } from "@/server/auth/page-guards";
import { candidateListQuerySchema, listCandidates } from "@/server/services/candidates-service";
import { formatDate, scoreBadgeClass } from "@/lib/utils";

export const metadata = { title: "Candidates" };

export default async function CandidatesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const staff = await requireStaffPage("view_candidates");
  const raw = await searchParams;
  const parsed = candidateListQuerySchema.safeParse({ ...raw, page: raw.page ?? "1", pageSize: "25" });
  const query = parsed.success ? parsed.data : candidateListQuerySchema.parse({});
  const result = await listCandidates(staff, query);
  const canAdd = staff.role !== "hiring_manager";

  return (
    <>
      <PageHeader
        title="Candidates"
        description="Search candidate profiles, filter by skills and experience, and open explainable match evidence."
        actions={canAdd ? <ButtonLink href="/candidates/new" variant="primary"><Plus className="h-4 w-4" /> Add candidate</ButtonLink> : null}
      />

      <form method="get" action="/candidates" className="grid gap-2 rounded-lg border border-border bg-card p-3 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_90px_90px_auto]">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input name="search" defaultValue={raw.search ?? ""} placeholder="Name, email or headline" aria-label="Search candidates" className="h-9 w-full rounded-md border border-input bg-background pl-9 pr-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        </div>
        <input name="skill" defaultValue={raw.skill ?? ""} placeholder="Skill (e.g. Python)" aria-label="Skill" className="h-9 rounded-md border border-input bg-background px-3 text-sm" />
        <input name="location" defaultValue={raw.location ?? ""} placeholder="Location" aria-label="Location" className="h-9 rounded-md border border-input bg-background px-3 text-sm" />
        <input name="minExperience" defaultValue={raw.minExperience ?? ""} type="number" min={0} max={60} step="0.5" placeholder="Min yrs" aria-label="Minimum experience" className="h-9 rounded-md border border-input bg-background px-3 text-sm" />
        <input name="maxExperience" defaultValue={raw.maxExperience ?? ""} type="number" min={0} max={60} step="0.5" placeholder="Max yrs" aria-label="Maximum experience" className="h-9 rounded-md border border-input bg-background px-3 text-sm" />
        <button type="submit" className="h-9 rounded-md border border-border px-4 text-sm font-medium hover:bg-muted">Filter</button>
      </form>

      {result.items.length === 0 ? (
        <EmptyState icon={<Users className="h-5 w-5" />} title="No candidates found" description="Adjust your filters, or add a candidate or share a published job." />
      ) : (
        <TableWrap>
          <thead>
            <tr>
              <Th>Candidate</Th>
              <Th>Location</Th>
              <Th>Experience</Th>
              <Th>Skills</Th>
              <Th>Applications</Th>
              <Th className="text-right">Top match</Th>
            </tr>
          </thead>
          <tbody>
            {result.items.map((c) => (
              <tr key={c.id} className="hover:bg-muted/30">
                <Td>
                  <Link href={`/candidates/${c.id}`} className="font-medium hover:underline">{c.fullName}</Link>
                  <p className="mt-0.5 text-xs text-muted-foreground">{c.email}{c.headline ? ` · ${c.headline}` : ""}</p>
                </Td>
                <Td className="text-muted-foreground">{c.location ?? "—"}</Td>
                <Td className="tabular-nums">{c.totalExperienceYears ? `${Number(c.totalExperienceYears)} yrs` : "—"}</Td>
                <Td>
                  <div className="flex max-w-[240px] flex-wrap gap-1">
                    {c.skills.slice(0, 4).map((s) => <Badge key={s.name} className="border-border bg-muted text-foreground">{s.name}</Badge>)}
                    {c.skills.length > 4 ? <Badge>+{c.skills.length - 4}</Badge> : null}
                  </div>
                </Td>
                <Td className="tabular-nums">{c.applicationCount}</Td>
                <Td className="text-right">
                  {c.topMatchScore ? <Badge className={scoreBadgeClass(c.topMatchScore)}>{Number(c.topMatchScore).toFixed(0)}/100</Badge> : <span className="text-xs text-muted-foreground">—</span>}
                </Td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      )}
      <p className="text-xs text-muted-foreground">Showing {result.items.length} of {result.total} candidate(s). Newest first unless sorted.</p>
    </>
  );
}
