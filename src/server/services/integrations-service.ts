import "server-only";

import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { idempotencyKeys, integrations, organizations, users } from "@/db/schema";
import { decryptSecret, encryptSecret, signOAuthState, verifyOAuthState } from "@/lib/crypto";
import { getEnv } from "@/lib/env";
import { errors } from "@/lib/errors";
import type { SessionUser } from "@/server/auth/auth";
import type { StaffContext } from "@/server/auth/guards";
import { assertCan } from "@/server/auth/permissions";
import { isUniqueViolation, withContextTx, withOrgTx } from "@/server/db";
import { recordAudit, AUDIT } from "@/server/services/audit";

export const GOOGLE_PROVIDERS = ["gmail", "google_calendar", "google_drive"] as const;
export type GoogleProvider = (typeof GOOGLE_PROVIDERS)[number];

export const providerEnum = z.enum(GOOGLE_PROVIDERS);

const SCOPES: Record<GoogleProvider, string[]> = {
  gmail: [
    "https://www.googleapis.com/auth/gmail.send",
    "https://www.googleapis.com/auth/userinfo.email",
  ],
  google_calendar: [
    "https://www.googleapis.com/auth/calendar.events",
    "https://www.googleapis.com/auth/calendar.readonly",
    "https://www.googleapis.com/auth/userinfo.email",
  ],
  google_drive: [
    "https://www.googleapis.com/auth/drive.file",
    "https://www.googleapis.com/auth/userinfo.email",
  ],
};

export function googleProviderEnabled(provider: GoogleProvider): boolean {
  const env = getEnv();
  if (provider === "gmail") return env.GMAIL_ENABLED;
  if (provider === "google_calendar") return env.GOOGLE_CALENDAR_ENABLED;
  return env.GOOGLE_DRIVE_ENABLED;
}

export function googleOAuthConfigured(): boolean {
  const env = getEnv();
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_REDIRECT_URI);
}

export async function getGoogleConnectUrl(
  staff: StaffContext,
  providerInput: unknown,
): Promise<{ url: string; provider: GoogleProvider }> {
  assertCan(staff.role, "configure_integrations");
  const provider = providerEnum.parse(providerInput);
  if (!googleOAuthConfigured()) throw errors.integrationNotConfigured("Google OAuth");
  if (!googleProviderEnabled(provider)) throw errors.integrationNotConfigured(provider.replace("_", " "));
  const env = getEnv();
  const state = signOAuthState({
    orgId: staff.organizationId,
    userId: staff.userId,
    provider,
    nonce: crypto.randomUUID(),
    exp: Date.now() + 10 * 60 * 1000,
  });
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID ?? "",
    redirect_uri: env.GOOGLE_REDIRECT_URI ?? "",
    response_type: "code",
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    scope: SCOPES[provider].join(" "),
    state,
  });
  return { url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`, provider };
}

export async function handleGoogleCallback(
  session: SessionUser,
  input: { code: string; state: string },
): Promise<{ provider: GoogleProvider }> {
  if (!session.emailVerified) throw errors.emailNotVerified();
  const payload = verifyOAuthState(input.state);
  if (!payload) throw errors.validation("Invalid or expired OAuth state");
  const provider = providerEnum.parse(payload.provider);
  const env = getEnv();
  if (!googleOAuthConfigured()) throw errors.integrationNotConfigured("Google OAuth");
  if (!googleProviderEnabled(provider)) throw errors.integrationNotConfigured(provider.replace("_", " "));

  // Verify the signed-in user still has an active admin membership in the state's org.
  const staffRow = await withOrgTx(payload.orgId, async (tx) => {
    const [row] = await tx
      .select({ user: users, org: organizations })
      .from(users)
      .innerJoin(organizations, eq(organizations.id, users.organizationId))
      .where(and(eq(users.organizationId, payload.orgId), eq(users.id, payload.userId), eq(users.isActive, true)))
      .limit(1);
    return row ?? null;
  });
  if (!staffRow || staffRow.user.authUserId !== session.authUserId || staffRow.user.role !== "admin") {
    throw errors.forbidden("OAuth callback user does not match an active administrator");
  }

  // Consume the nonce once (replay protection).
  try {
    await withOrgTx(payload.orgId, async (tx) => {
      await tx.insert(idempotencyKeys).values({
        organizationId: payload.orgId,
        key: `oauth:${payload.nonce}`,
        actionType: "oauth_state",
        result: { provider, consumedAt: new Date().toISOString() },
      });
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw errors.validation("OAuth state was already used");
    throw err;
  }

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: input.code,
      client_id: env.GOOGLE_CLIENT_ID ?? "",
      client_secret: env.GOOGLE_CLIENT_SECRET ?? "",
      redirect_uri: env.GOOGLE_REDIRECT_URI ?? "",
      grant_type: "authorization_code",
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!tokenRes.ok) {
    const text = await tokenRes.text().catch(() => "");
    throw errors.upstream(`Google token exchange failed${text ? `: ${text.slice(0, 120)}` : ""}`);
  }
  const tokens = (await tokenRes.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };
  if (!tokens.access_token) throw errors.upstream("Google token exchange returned no access token");

  let accountEmail: string | null = null;
  try {
    const infoRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (infoRes.ok) {
      const info = (await infoRes.json()) as { email?: string };
      accountEmail = info.email ?? null;
    }
  } catch {
    accountEmail = null;
  }

  const encrypted = encryptSecret(
    JSON.stringify({
      refreshToken: tokens.refresh_token ?? null,
      accessToken: tokens.access_token,
      expiresAt: tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : null,
      email: accountEmail,
    }),
  );

  await withOrgTx(payload.orgId, async (tx) => {
    await tx
      .insert(integrations)
      .values({
        organizationId: payload.orgId,
        provider,
        accountEmail,
        encryptedCredentials: encrypted,
        scopes: SCOPES[provider],
        connectionStatus: "connected",
        connectedBy: payload.userId,
      })
      .onConflictDoUpdate({
        target: [integrations.organizationId, integrations.provider],
        set: {
          accountEmail,
          encryptedCredentials: encrypted,
          scopes: SCOPES[provider],
          connectionStatus: "connected",
          connectedBy: payload.userId,
          updatedAt: new Date(),
        },
      });
    await recordAudit(tx, {
      organizationId: payload.orgId,
      userId: payload.userId,
      action: AUDIT.integrationConnected,
      entityType: "integration",
      entityId: provider,
      newValues: { provider, accountEmail },
    });
  });

  return { provider };
}

export const smtpSchema = z.object({
  host: z.string().trim().min(1).max(255),
  port: z.coerce.number().int().min(1).max(65535),
  username: z.string().trim().max(255).optional(),
  password: z.string().min(1).max(500),
  secure: z.boolean().optional(),
  fromEmail: z.string().trim().email().max(255),
  fromName: z.string().trim().min(1).max(120).default("Recruiting"),
});

export async function configureSmtp(staff: StaffContext, input: z.infer<typeof smtpSchema>) {
  assertCan(staff.role, "configure_integrations");
  const creds = {
    host: input.host,
    port: input.port,
    username: input.username || undefined,
    password: input.password,
    secure: input.secure ?? input.port === 465,
    fromEmail: input.fromEmail,
    fromName: input.fromName,
  };
  return withOrgTx(staff.organizationId, async (tx) => {
    const encrypted = encryptSecret(JSON.stringify(creds));
    const [row] = await tx
      .insert(integrations)
      .values({
        organizationId: staff.organizationId,
        provider: "smtp",
        accountEmail: input.fromEmail,
        encryptedCredentials: encrypted,
        scopes: [],
        connectionStatus: "connected",
        connectedBy: staff.userId,
      })
      .onConflictDoUpdate({
        target: [integrations.organizationId, integrations.provider],
        set: {
          accountEmail: input.fromEmail,
          encryptedCredentials: encrypted,
          scopes: [],
          connectionStatus: "connected",
          connectedBy: staff.userId,
          updatedAt: new Date(),
        },
      })
      .returning({ id: integrations.id, provider: integrations.provider, accountEmail: integrations.accountEmail, connectionStatus: integrations.connectionStatus });
    await recordAudit(tx, {
      organizationId: staff.organizationId,
      userId: staff.userId,
      action: AUDIT.smtpConfigured,
      entityType: "integration",
      entityId: row?.id ?? "smtp",
      newValues: { host: input.host, port: input.port, fromEmail: input.fromEmail },
    });
    return row;
  });
}

export async function listIntegrations(staff: StaffContext) {
  assertCan(staff.role, "configure_integrations");
  const env = getEnv();
  return withOrgTx(staff.organizationId, async (tx) => {
    const rows = await tx.select().from(integrations).where(eq(integrations.organizationId, staff.organizationId));
    const map = new Map(rows.map((r) => [r.provider, r]));
    const sanitize = (provider?: string) => {
      const row = provider ? map.get(provider) : rows.find((r) => r.provider === "google_calendar");
      if (!row) return { connected: false, accountEmail: null, connectionStatus: "disconnected", connectedAt: null as string | null };
      return {
        id: row.id,
        connected: row.connectionStatus === "connected",
        accountEmail: row.accountEmail,
        connectionStatus: row.connectionStatus,
        updatedAt: row.updatedAt,
      };
    };
    const google = googleOAuthConfigured();
    return {
      gmail: {
        ...sanitize("gmail"),
        configured: google && env.GMAIL_ENABLED,
        oauthReady: google,
        enabledByPolicy: env.GMAIL_ENABLED,
      },
      google_calendar: {
        ...sanitize("google_calendar"),
        configured: google && env.GOOGLE_CALENDAR_ENABLED,
        oauthReady: google,
        enabledByPolicy: env.GOOGLE_CALENDAR_ENABLED,
      },
      google_drive: {
        ...sanitize("google_drive"),
        configured: google && env.GOOGLE_DRIVE_ENABLED,
        oauthReady: google,
        enabledByPolicy: env.GOOGLE_DRIVE_ENABLED,
      },
      smtp: {
        ...sanitize("smtp"),
        configured: Boolean(map.get("smtp")?.connectionStatus === "connected" || (env.SMTP_HOST && env.SMTP_FROM_EMAIL)),
        envFallbackConfigured: Boolean(env.SMTP_HOST && env.SMTP_FROM_EMAIL),
      },
      emailDeliveryMode: env.GMAIL_ENABLED && sanitize("gmail").connected
        ? "gmail"
        : map.get("smtp")?.connectionStatus === "connected"
          ? "smtp"
          : env.SMTP_HOST && env.SMTP_FROM_EMAIL
            ? "smtp-env"
            : "dev-sink",
    };
  });
}

export async function disconnectIntegration(staff: StaffContext, integrationId: string) {
  assertCan(staff.role, "configure_integrations");
  return withOrgTx(staff.organizationId, async (tx) => {
    const [existing] = await tx
      .select()
      .from(integrations)
      .where(and(eq(integrations.organizationId, staff.organizationId), eq(integrations.id, integrationId)))
      .limit(1);
    if (!existing) throw errors.notFound("Integration");
    const [row] = await tx
      .update(integrations)
      .set({
        connectionStatus: "disconnected",
        encryptedCredentials: null,
        scopes: [],
        updatedAt: new Date(),
      })
      .where(eq(integrations.id, existing.id))
      .returning({ id: integrations.id, provider: integrations.provider, connectionStatus: integrations.connectionStatus, accountEmail: integrations.accountEmail });
    await recordAudit(tx, {
      organizationId: staff.organizationId,
      userId: staff.userId,
      action: AUDIT.integrationDisconnected,
      entityType: "integration",
      entityId: existing.id,
      oldValues: { provider: existing.provider, accountEmail: existing.accountEmail },
    });
    return row;
  });
}

export async function getIntegrationStatus(staff: StaffContext, integrationId: string) {
  assertCan(staff.role, "configure_integrations");
  return withOrgTx(staff.organizationId, async (tx) => {
    const [row] = await tx
      .select({
        id: integrations.id,
        provider: integrations.provider,
        accountEmail: integrations.accountEmail,
        connectionStatus: integrations.connectionStatus,
        scopes: integrations.scopes,
        lastSyncAt: integrations.lastSyncAt,
        updatedAt: integrations.updatedAt,
      })
      .from(integrations)
      .where(and(eq(integrations.organizationId, staff.organizationId), eq(integrations.id, integrationId)))
      .limit(1);
    if (!row) throw errors.notFound("Integration");
    return row;
  });
}

export async function getDecryptedIntegrationCredentials(orgId: string, provider: string) {
  return withOrgTx(orgId, async (tx) => {
    const [row] = await tx
      .select()
      .from(integrations)
      .where(
        and(
          eq(integrations.organizationId, orgId),
          eq(integrations.provider, provider),
          eq(integrations.connectionStatus, "connected"),
        ),
      )
      .limit(1);
    if (!row?.encryptedCredentials) return null;
    return JSON.parse(decryptSecret(row.encryptedCredentials)) as Record<string, unknown>;
  });
}

export { withContextTx };
