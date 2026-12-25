"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Copy, UserPlus } from "lucide-react";
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, Field, Input, Select, TableWrap, Td, Th } from "@/components/ui";
import { apiRequest, formatDate, roleLabel, statusBadgeClass } from "@/lib/utils";

type SettingsOrg = {
  id: string;
  name: string;
  website: string | null;
  industry: string | null;
  companySize: string | null;
  timezone: string;
  retentionDays: number;
  invitationHours: number;
  recruiterFollowUpHours: number;
  matchingWeights: {
    required_skills: number;
    experience: number;
    role_relevance: number;
    preferred_skills: number;
    certifications: number;
  };
};

type SettingsUser = {
  id: string;
  email: string;
  fullName: string;
  role: string;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
};

type SettingsInvitation = {
  id: string;
  email: string;
  role: string;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
};

export function SettingsClient({
  org: initialOrg,
  users: initialUsers,
  invitations: initialInvitations,
  currentUserId,
}: {
  org: SettingsOrg;
  users: SettingsUser[];
  invitations: SettingsInvitation[];
  currentUserId: string;
}) {
  const router = useRouter();
  const [org, setOrg] = useState(initialOrg);
  const [users, setUsers] = useState(initialUsers);
  const [invitations, setInvitations] = useState(initialInvitations);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("recruiter");
  const [createdInvite, setCreatedInvite] = useState<{ acceptUrl: string; email: string } | null>(null);
  const [nowMs] = useState(() => Date.now());

  async function saveOrg(event: FormEvent) {
    event.preventDefault();
    setBusy("org");
    setError(null);
    setMessage(null);
    const total = Object.values(org.matchingWeights).reduce((a, b) => a + b, 0);
    if (Math.abs(total - 1) > 0.001) {
      setError(`Matching weights must total 1.0 (currently ${total.toFixed(2)}).`);
      setBusy(null);
      return;
    }
    try {
      const updated = await apiRequest<{ name: string }>("/api/v1/auth/organization", {
        method: "PATCH",
        body: {
          name: org.name,
          website: org.website || null,
          industry: org.industry || null,
          companySize: org.companySize || null,
          timezone: org.timezone,
          retentionDays: Number(org.retentionDays),
          followUp: {
            invitationHours: Number(org.invitationHours),
            recruiterFollowUpHours: Number(org.recruiterFollowUpHours),
          },
          matchingWeights: {
            required_skills: Number(org.matchingWeights.required_skills),
            experience: Number(org.matchingWeights.experience),
            role_relevance: Number(org.matchingWeights.role_relevance),
            preferred_skills: Number(org.matchingWeights.preferred_skills),
            certifications: Number(org.matchingWeights.certifications),
          },
        },
      });
      setMessage(`Organization settings saved (${updated.name}).`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save settings");
    } finally {
      setBusy(null);
    }
  }

  async function updateUser(userId: string, patch: { role?: string; isActive?: boolean }) {
    setBusy(`user:${userId}`);
    setError(null);
    setMessage(null);
    try {
      const updated = await apiRequest<{ role: string; isActive: boolean }>(`/api/v1/auth/users/${userId}`, {
        method: "PATCH",
        body: patch,
      });
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, role: updated.role, isActive: updated.isActive } : u)));
      setMessage("Team member updated. Deactivated users lose access immediately on their next request.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update user");
    } finally {
      setBusy(null);
    }
  }

  async function invite(event: FormEvent) {
    event.preventDefault();
    setBusy("invite");
    setError(null);
    setMessage(null);
    setCreatedInvite(null);
    try {
      const res = await apiRequest<{ invitationId: string; acceptUrl: string; email: string; role: string; expiresAt: string }>(
        "/api/v1/auth/invitations",
        { method: "POST", body: { email: inviteEmail.trim(), role: inviteRole } },
      );
      setCreatedInvite({ acceptUrl: res.acceptUrl, email: res.email });
      setInvitations((prev) => [
        {
          id: res.invitationId,
          email: res.email,
          role: res.role,
          expiresAt: res.expiresAt,
          acceptedAt: null,
          revokedAt: null,
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ]);
      setInviteEmail("");
      setMessage("Invitation created. Share the single-use link below — the raw token is shown only once.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to create invitation");
    } finally {
      setBusy(null);
    }
  }

  function weightField(key: keyof SettingsOrg["matchingWeights"], label: string) {
    return (
      <Field key={key} label={label} htmlFor={`weight-${key}`}>
        <Input
          id={`weight-${key}`}
          type="number"
          min={0}
          max={1}
          step="0.01"
          value={org.matchingWeights[key]}
          onChange={(e) =>
            setOrg((prev) => ({
              ...prev,
              matchingWeights: { ...prev.matchingWeights, [key]: Number(e.target.value) },
            }))
          }
        />
      </Field>
    );
  }

  return (
    <div className="space-y-5">
      {error ? <Alert variant="error">{error}</Alert> : null}
      {message ? <Alert variant="success">{message}</Alert> : null}

      <Card>
        <CardHeader>
          <CardTitle>Organization profile & AI matching weights</CardTitle>
          <p className="text-xs text-muted-foreground">
            Matching weights must total 100% (1.0). The default is required skills 40%, experience 25%, role relevance 20%, preferred skills 10%, certifications 5%.
          </p>
        </CardHeader>
        <CardContent>
          <form onSubmit={saveOrg} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Organization name" htmlFor="set-name">
                <Input id="set-name" value={org.name} onChange={(e) => setOrg((p) => ({ ...p, name: e.target.value }))} required />
              </Field>
              <Field label="Website" htmlFor="set-website">
                <Input id="set-website" type="url" value={org.website ?? ""} onChange={(e) => setOrg((p) => ({ ...p, website: e.target.value }))} />
              </Field>
              <Field label="Industry" htmlFor="set-industry">
                <Input id="set-industry" value={org.industry ?? ""} onChange={(e) => setOrg((p) => ({ ...p, industry: e.target.value }))} />
              </Field>
              <Field label="Company size" htmlFor="set-size">
                <Input id="set-size" value={org.companySize ?? ""} onChange={(e) => setOrg((p) => ({ ...p, companySize: e.target.value }))} />
              </Field>
              <Field label="Default timezone" htmlFor="set-tz">
                <Input id="set-tz" value={org.timezone} onChange={(e) => setOrg((p) => ({ ...p, timezone: e.target.value }))} />
              </Field>
              <Field label="Data retention days" htmlFor="set-retention">
                <Input id="set-retention" type="number" min={30} max={3650} value={org.retentionDays} onChange={(e) => setOrg((p) => ({ ...p, retentionDays: Number(e.target.value) }))} />
              </Field>
              <Field label="Invitation follow-up threshold (hours)" htmlFor="set-inv-hours">
                <Input id="set-inv-hours" type="number" min={1} max={720} value={org.invitationHours} onChange={(e) => setOrg((p) => ({ ...p, invitationHours: Number(e.target.value) }))} />
              </Field>
              <Field label="Recruiter follow-up threshold (hours)" htmlFor="set-follow-hours">
                <Input id="set-follow-hours" type="number" min={1} max={720} value={org.recruiterFollowUpHours} onChange={(e) => setOrg((p) => ({ ...p, recruiterFollowUpHours: Number(e.target.value) }))} />
              </Field>
            </div>
            <div>
              <p className="mb-2 text-sm font-medium">Matching weights</p>
              <div className="grid gap-3 sm:grid-cols-5">
                {weightField("required_skills", "Required skills")}
                {weightField("experience", "Experience")}
                {weightField("role_relevance", "Role relevance")}
                {weightField("preferred_skills", "Preferred skills")}
                {weightField("certifications", "Certifications")}
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">
                Total: {Object.values(org.matchingWeights).reduce((a, b) => a + b, 0).toFixed(2)}. Matching never uses protected characteristics and never rejects candidates automatically.
              </p>
            </div>
            <Button type="submit" variant="primary" disabled={busy === "org"}>
              {busy === "org" ? "Saving…" : "Save organization settings"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Team & roles</CardTitle>
          <p className="text-xs text-muted-foreground">
            Roles are enforced on the backend and with Postgres row-level security. Deactivation takes effect immediately because <code className="font-mono">is_active</code> is checked on every request.
          </p>
        </CardHeader>
        <CardContent className="p-0">
          <TableWrap className="rounded-none border-0 border-t border-border">
            <thead>
              <tr>
                <Th>Member</Th>
                <Th>Role</Th>
                <Th>Status</Th>
                <Th>Last login</Th>
                <Th className="text-right">Actions</Th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <Td>
                    <p className="font-medium">{u.fullName}{u.id === currentUserId ? <span className="ml-1.5 text-xs text-muted-foreground">(you)</span> : null}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{u.email}</p>
                  </Td>
                  <Td>
                    <Select
                      aria-label={`Role for ${u.fullName}`}
                      className="h-8 max-w-[170px] text-xs"
                      value={u.role}
                      disabled={busy !== null}
                      onChange={(e) => void updateUser(u.id, { role: e.target.value })}
                    >
                      <option value="admin">{roleLabel("admin")}</option>
                      <option value="recruiter">{roleLabel("recruiter")}</option>
                      <option value="hiring_manager">{roleLabel("hiring_manager")}</option>
                    </Select>
                  </Td>
                  <Td><Badge className={statusBadgeClass(u.isActive ? "active" : "cancelled")}>{u.isActive ? "Active" : "Deactivated"}</Badge></Td>
                  <Td className="whitespace-nowrap text-xs text-muted-foreground">{u.lastLoginAt ? formatDate(u.lastLoginAt) : "—"}</Td>
                  <Td className="text-right">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy !== null}
                      onClick={() => void updateUser(u.id, { isActive: !u.isActive })}
                    >
                      {busy === `user:${u.id}` ? "Saving…" : u.isActive ? "Deactivate" : "Reactivate"}
                    </Button>
                  </Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        </CardContent>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Invite staff</CardTitle>
            <p className="text-xs text-muted-foreground">Invitations are single-use, time-limited, stored hashed and accepted only by a verified account with the matching email.</p>
          </CardHeader>
          <CardContent className="space-y-4">
            <form onSubmit={invite} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
                <Field label="Email" htmlFor="invite-email">
                  <Input id="invite-email" type="email" required value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="person@company.com" />
                </Field>
                <Field label="Role" htmlFor="invite-role">
                  <Select id="invite-role" value={inviteRole} onChange={(e) => setInviteRole(e.target.value)}>
                    <option value="recruiter">Recruiter</option>
                    <option value="hiring_manager">Hiring Manager</option>
                    <option value="admin">HR Administrator</option>
                  </Select>
                </Field>
              </div>
              <Button type="submit" variant="primary" disabled={busy === "invite"}>
                <UserPlus className="h-4 w-4" /> {busy === "invite" ? "Creating…" : "Create invitation"}
              </Button>
            </form>
            {createdInvite ? (
              <Alert variant="success" title={`Invitation link for ${createdInvite.email}`}>
                <div className="mt-2 flex items-center gap-2">
                  <input readOnly value={createdInvite.acceptUrl} aria-label="Invitation link" className="h-8 flex-1 rounded border border-border bg-background px-2 font-mono text-[11px]" />
                  <Button size="sm" variant="outline" onClick={() => void navigator.clipboard?.writeText(createdInvite.acceptUrl)}>
                    <Copy className="h-3.5 w-3.5" /> Copy
                  </Button>
                </div>
                <p className="mt-1.5 text-xs">This raw token is shown once and cannot be recovered.</p>
              </Alert>
            ) : null}
            <div className="space-y-2">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Recent invitations</p>
              {invitations.length === 0 ? (
                <p className="text-sm text-muted-foreground">No invitations created yet.</p>
              ) : (
                invitations.slice(0, 8).map((inv) => (
                  <div key={inv.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm">
                    <div>
                      <p className="font-medium">{inv.email}</p>
                      <p className="text-xs text-muted-foreground">{roleLabel(inv.role)} · Expires {formatDate(inv.expiresAt)}</p>
                    </div>
                    <Badge className={statusBadgeClass(inv.acceptedAt ? "approved" : inv.revokedAt ? "cancelled" : new Date(inv.expiresAt).getTime() < nowMs ? "expired" : "pending")}>
                      {inv.acceptedAt ? "Accepted" : inv.revokedAt ? "Revoked" : new Date(inv.expiresAt).getTime() < nowMs ? "Expired" : "Pending"}
                    </Badge>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Privacy & data protection</CardTitle>
            <p className="text-xs text-muted-foreground">Candidate data processing, retention and deletion controls.</p>
          </CardHeader>
          <CardContent className="space-y-3 text-sm leading-6 text-muted-foreground">
            <p>
              Candidate consent is recorded with timestamp and policy version. Candidates can view their own profile,
              applications, documents, interviews and communications; internal notes, match assessments and AI summaries are never
              exposed to candidates.
            </p>
            <ul className="list-disc space-y-1 pl-5">
              <li>Retention window: <span className="font-medium text-foreground">{org.retentionDays} days</span> (reviewed by the daily maintenance job).</li>
              <li>Export a candidate&apos;s organization-scoped data via <code className="font-mono text-xs">GET /api/v1/candidates/&#123;id&#125;/export</code> (admin).</li>
              <li>Delete candidate data and stored resume objects via <code className="font-mono text-xs">DELETE /api/v1/candidates/&#123;id&#125;</code> (admin).</li>
              <li>Neon Auth identities are managed separately; remove an identity only if it is not used by any other organization or role.</li>
              <li>Database branches and backups follow your Neon retention window; R2 objects must be exported separately (rclone) for backups.</li>
            </ul>
            <p className="text-xs">
              Before processing real candidate data, review cross-border data transfer obligations (e.g., India DPDP Act), configure
              custom SMTP and trusted domains for Neon Auth, and move to an appropriate Vercel/Neon plan.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
