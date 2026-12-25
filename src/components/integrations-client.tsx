"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Mail, CalendarDays, HardDrive, Server, Plug, ExternalLink } from "lucide-react";
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, Field, Input, Select } from "@/components/ui";
import { apiRequest, formatDateTime, statusBadgeClass } from "@/lib/utils";

type ProviderState = {
  id?: string;
  connected: boolean;
  accountEmail: string | null;
  connectionStatus: string;
  updatedAt?: string;
  configured: boolean;
  oauthReady?: boolean;
  enabledByPolicy?: boolean;
  envFallbackConfigured?: boolean;
};

export type IntegrationsState = {
  gmail: ProviderState;
  google_calendar: ProviderState;
  google_drive: ProviderState;
  smtp: ProviderState;
  emailDeliveryMode: string;
};

export function IntegrationsClient({
  initial,
  connectedParam,
  errorParam,
}: {
  initial: IntegrationsState;
  connectedParam?: string;
  errorParam?: string;
}) {
  const router = useRouter();
  const [state, setState] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(
    errorParam ? `Connection failed (${errorParam}). Check OAuth configuration and try again.` : null,
  );
  const [message, setMessage] = useState<string | null>(
    connectedParam ? `${connectedParam.replace("_", " ")} connected successfully.` : null,
  );
  const [smtpForm, setSmtpForm] = useState({
    host: "",
    port: "587",
    username: "",
    password: "",
    fromEmail: "",
    fromName: "Recruiting",
    secure: false,
  });

  async function disconnect(provider: keyof IntegrationsState) {
    const p = state[provider] as ProviderState;
    if (!p.id) return;
    if (!window.confirm(`Disconnect ${provider.replace("_", " ")}? Stored credentials will be deleted.`)) return;
    setBusy(`disconnect:${provider}`);
    setError(null);
    try {
      await apiRequest(`/api/v1/integrations/${p.id}/disconnect`, { method: "POST", body: {} });
      setState((prev) => ({
        ...prev,
        [provider]: { ...(prev[provider] as ProviderState), connected: false, connectionStatus: "disconnected", accountEmail: null, id: undefined },
      }));
      setMessage(`${provider.replace("_", " ")} disconnected.`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Disconnect failed");
    } finally {
      setBusy(null);
    }
  }

  async function saveSmtp(event: FormEvent) {
    event.preventDefault();
    setBusy("smtp");
    setError(null);
    setMessage(null);
    try {
      const row = await apiRequest<{ id: string; accountEmail: string | null; connectionStatus: string }>("/api/v1/integrations/smtp", {
        method: "POST",
        body: {
          host: smtpForm.host.trim(),
          port: Number(smtpForm.port),
          username: smtpForm.username.trim() || undefined,
          password: smtpForm.password,
          secure: smtpForm.secure,
          fromEmail: smtpForm.fromEmail.trim(),
          fromName: smtpForm.fromName.trim() || "Recruiting",
        },
      });
      setState((prev) => ({
        ...prev,
        smtp: { ...prev.smtp, id: row.id, connected: true, accountEmail: row.accountEmail, connectionStatus: "connected", configured: true },
        emailDeliveryMode: prev.gmail.configured && prev.gmail.connected ? prev.emailDeliveryMode : "smtp",
      }));
      setMessage("SMTP configured. Credentials are encrypted at rest and never returned to the browser.");
      setSmtpForm((prev) => ({ ...prev, password: "" }));
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save SMTP settings");
    } finally {
      setBusy(null);
    }
  }

  const googleProviders = [
    { key: "gmail" as const, title: "Gmail", icon: Mail, description: "Send approved candidate emails through your Google Workspace account (gmail.send scope)." },
    { key: "google_calendar" as const, title: "Google Calendar", icon: CalendarDays, description: "Read interviewer availability and create or update interview events after approval." },
    { key: "google_drive" as const, title: "Google Drive", icon: HardDrive, description: "Optional document backup (P2). The app stays fully functional without Drive." },
  ];

  function googleCard(item: (typeof googleProviders)[number]) {
    const p = state[item.key] as ProviderState;
    const Icon = item.icon;
    return (
      <Card key={item.key}>
        <CardHeader>
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2">
              <Icon className="h-4 w-4 text-muted-foreground" />
              <CardTitle>{item.title}</CardTitle>
            </div>
            <Badge className={statusBadgeClass(p.connected ? "connected" : p.configured ? "pending" : "disconnected")}>
              {p.connected ? "Connected" : p.configured ? "Ready to connect" : "Not configured"}
            </Badge>
          </div>
          <p className="text-xs leading-5 text-muted-foreground">{item.description}</p>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {p.connected ? (
            <p className="text-xs text-muted-foreground">
              Account: <span className="font-medium text-foreground">{p.accountEmail ?? "Google account"}</span>
              {p.updatedAt ? ` · Updated ${formatDateTime(p.updatedAt)}` : ""}
            </p>
          ) : null}
          {!p.oauthReady ? (
            <Alert variant="info">
              Requires <code className="font-mono text-[11px]">GOOGLE_CLIENT_ID</code>, <code className="font-mono text-[11px]">GOOGLE_CLIENT_SECRET</code> and <code className="font-mono text-[11px]">GOOGLE_REDIRECT_URI</code>. The app works without this integration.
            </Alert>
          ) : !p.enabledByPolicy ? (
            <Alert variant="info">
              OAuth credentials are present, but this integration is disabled by environment policy (<code className="font-mono text-[11px]">{item.key === "gmail" ? "GMAIL_ENABLED" : item.key === "google_calendar" ? "GOOGLE_CALENDAR_ENABLED" : "GOOGLE_DRIVE_ENABLED"}=false</code>). Enable it explicitly to connect.
            </Alert>
          ) : (
            <div className="flex flex-wrap gap-2">
              <a
                href={`/api/v1/integrations/google/connect?provider=${item.key}`}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:opacity-90"
              >
                <ExternalLink className="h-3.5 w-3.5" /> {p.connected ? "Reconnect" : "Connect with Google"}
              </a>
              {p.connected && p.id ? (
                <Button size="sm" variant="outline" onClick={() => disconnect(item.key)} disabled={busy !== null}>
                  {busy === `disconnect:${item.key}` ? "Disconnecting…" : "Disconnect"}
                </Button>
              ) : null}
            </div>
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      {error ? <Alert variant="error">{error}</Alert> : null}
      {message ? <Alert variant="success">{message}</Alert> : null}

      <Alert variant={state.emailDeliveryMode === "dev-sink" ? "warning" : "info"}>
        <span className="font-medium">Active email delivery mode:</span>{" "}
        {state.emailDeliveryMode === "dev-sink"
          ? "Record-only development sink. Approved emails are logged with provider dev-sink and are NOT delivered externally until Gmail or SMTP is configured."
          : state.emailDeliveryMode === "smtp-env"
            ? "SMTP from environment variables."
            : state.emailDeliveryMode}
        {" "}· Candidate emails always require human approval (except the transactional application acknowledgement).
      </Alert>

      <div className="grid gap-4 lg:grid-cols-2">
        {googleProviders.map(googleCard)}
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2">
              <Server className="h-4 w-4 text-muted-foreground" />
              <CardTitle>SMTP (application email)</CardTitle>
            </div>
            <Badge className={statusBadgeClass(state.smtp.connected ? "connected" : state.smtp.envFallbackConfigured ? "pending" : "disconnected")}>
              {state.smtp.connected ? "Connected" : state.smtp.envFallbackConfigured ? "Env fallback configured" : "Not configured"}
            </Badge>
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            Alternative to Gmail. Credentials are encrypted with AES-256-GCM at the application layer and never exposed to the frontend. Neon Auth emails use their own SMTP settings, not these.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          {state.smtp.connected ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3 text-sm">
              <span>
                Sending as <span className="font-medium">{state.smtp.accountEmail ?? "configured sender"}</span>
              </span>
              {state.smtp.id ? (
                <Button size="sm" variant="outline" onClick={() => disconnect("smtp")} disabled={busy !== null}>
                  {busy === "disconnect:smtp" ? "Disconnecting…" : "Disconnect"}
                </Button>
              ) : null}
            </div>
          ) : null}
          <form onSubmit={saveSmtp} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="SMTP host" htmlFor="smtp-host">
                <Input id="smtp-host" value={smtpForm.host} onChange={(e) => setSmtpForm((p) => ({ ...p, host: e.target.value }))} required placeholder="smtp.example.com" />
              </Field>
              <Field label="Port" htmlFor="smtp-port" hint="587 with STARTTLS or 465 with implicit TLS">
                <Select id="smtp-port" value={smtpForm.port} onChange={(e) => setSmtpForm((p) => ({ ...p, port: e.target.value, secure: e.target.value === "465" }))}>
                  <option value="587">587 (STARTTLS)</option>
                  <option value="465">465 (TLS)</option>
                </Select>
              </Field>
              <Field label="Username" htmlFor="smtp-user">
                <Input id="smtp-user" value={smtpForm.username} onChange={(e) => setSmtpForm((p) => ({ ...p, username: e.target.value }))} autoComplete="off" />
              </Field>
              <Field label="Password" htmlFor="smtp-pass">
                <Input id="smtp-pass" type="password" value={smtpForm.password} onChange={(e) => setSmtpForm((p) => ({ ...p, password: e.target.value }))} required autoComplete="new-password" />
              </Field>
              <Field label="From email" htmlFor="smtp-from">
                <Input id="smtp-from" type="email" value={smtpForm.fromEmail} onChange={(e) => setSmtpForm((p) => ({ ...p, fromEmail: e.target.value }))} required placeholder="recruiting@company.com" />
              </Field>
              <Field label="From name" htmlFor="smtp-from-name">
                <Input id="smtp-from-name" value={smtpForm.fromName} onChange={(e) => setSmtpForm((p) => ({ ...p, fromName: e.target.value }))} required />
              </Field>
            </div>
            <Button type="submit" variant="primary" disabled={busy === "smtp"}>
              <Plug className="h-4 w-4" /> {busy === "smtp" ? "Saving…" : state.smtp.connected ? "Replace SMTP configuration" : "Connect SMTP"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        Google OAuth callbacks are protected with a signed, single-use, 10-minute state token bound to the administrator and organization. Tokens are encrypted before storage. Need to review status? <Link href="/api/v1/integrations" className="underline">Integration API</Link>.
      </p>
    </div>
  );
}
