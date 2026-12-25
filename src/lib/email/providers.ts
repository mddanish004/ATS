import "server-only";

import crypto from "node:crypto";
import nodemailer from "nodemailer";
import { and, eq, inArray } from "drizzle-orm";
import { integrations } from "@/db/schema";
import { decryptSecret } from "@/lib/crypto";
import { getEnv } from "@/lib/env";
import { errors } from "@/lib/errors";
import type { EmailMessage, EmailProvider, SentEmail } from "@/lib/email/types";
import { withOrgTx } from "@/server/db";

/** Local/dev email sink: records delivery metadata without sending external mail. */
export class DevSinkEmailProvider implements EmailProvider {
  readonly name = "dev-sink";
  async send(message: EmailMessage): Promise<SentEmail> {
    void message;
    return { provider: this.name, providerMessageId: `dev-sink-${crypto.randomUUID()}` };
  }
}

type SmtpCredentials = {
  host: string;
  port: number;
  username?: string;
  password?: string;
  secure?: boolean;
  fromEmail: string;
  fromName?: string;
};

export class SmtpEmailProvider implements EmailProvider {
  readonly name = "smtp";
  private readonly transporter: nodemailer.Transporter;
  private readonly fromEmail: string;
  private readonly fromName: string;

  constructor(creds: SmtpCredentials) {
    this.fromEmail = creds.fromEmail;
    this.fromName = creds.fromName ?? "Recruiting";
    const secure = creds.secure ?? creds.port === 465;
    this.transporter = nodemailer.createTransport({
      host: creds.host,
      port: creds.port,
      secure,
      requireTLS: !secure,
      auth: creds.username ? { user: creds.username, pass: creds.password ?? "" } : undefined,
      tls: { minVersion: "TLSv1.2" },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }

  async send(message: EmailMessage): Promise<SentEmail> {
    const fromEmail = message.fromEmail || this.fromEmail;
    const fromName = message.fromName || this.fromName;
    const info = await this.transporter.sendMail({
      from: `"${fromName.replace(/"/g, "'")}" <${fromEmail}>`,
      to: message.to,
      subject: message.subject,
      text: message.body,
    });
    return { provider: this.name, providerMessageId: info.messageId };
  }
}

type GoogleCredentials = {
  refreshToken?: string;
  accessToken?: string;
  expiresAt?: number;
  email?: string;
};

async function getGoogleAccessToken(credentials: GoogleCredentials): Promise<string> {
  if (credentials.accessToken && credentials.expiresAt && credentials.expiresAt > Date.now() + 30_000) {
    return credentials.accessToken;
  }
  if (!credentials.refreshToken) throw errors.integrationNotConfigured("Google OAuth");
  const env = getEnv();
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    throw errors.integrationNotConfigured("Google OAuth");
  }
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: credentials.refreshToken,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw errors.upstream("Google token refresh failed");
  const json = (await res.json()) as { access_token?: string };
  if (!json.access_token) throw errors.upstream("Google token refresh returned no token");
  return json.access_token;
}

export class GmailEmailProvider implements EmailProvider {
  readonly name = "gmail";
  private readonly credentials: GoogleCredentials;
  private readonly fromEmail: string;

  constructor(credentials: GoogleCredentials, accountEmail?: string | null) {
    this.credentials = credentials;
    this.fromEmail = credentials.email ?? accountEmail ?? "";
  }

  async send(message: EmailMessage): Promise<SentEmail> {
    const accessToken = await getGoogleAccessToken(this.credentials);
    const fromEmail = message.fromEmail || this.fromEmail;
    const headers = [
      `From: ${fromEmail}`,
      `To: ${message.to}`,
      `Subject: ${message.subject.replace(/[\r\n]/g, " ")}`,
      "MIME-Version: 1.0",
      'Content-Type: text/plain; charset="UTF-8"',
      "Content-Transfer-Encoding: base64",
    ];
    const raw = `${headers.join("\r\n")}\r\n\r\n${Buffer.from(message.body, "utf8").toString("base64")}`;
    const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ raw: Buffer.from(raw).toString("base64url") }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw errors.upstream(`Gmail send failed (${res.status})`);
    const json = (await res.json()) as { id?: string };
    return { provider: this.name, providerMessageId: json.id ?? crypto.randomUUID() };
  }
}

export type ResolvedEmailProvider = {
  provider: EmailProvider;
  fromEmail: string;
  fromName: string;
};

export async function getEmailProviderForOrg(orgId: string): Promise<ResolvedEmailProvider> {
  const env = getEnv();
  const rows = await withOrgTx(orgId, async (tx) => {
    return tx
      .select()
      .from(integrations)
      .where(
        and(
          eq(integrations.organizationId, orgId),
          inArray(integrations.provider, ["gmail", "smtp"]),
          eq(integrations.connectionStatus, "connected"),
        ),
      );
  });
  const gmail = rows.find((r) => r.provider === "gmail");
  const smtp = rows.find((r) => r.provider === "smtp");

  if (env.GMAIL_ENABLED && gmail?.encryptedCredentials && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    const creds = JSON.parse(decryptSecret(gmail.encryptedCredentials)) as GoogleCredentials;
    return {
      provider: new GmailEmailProvider(creds, gmail.accountEmail),
      fromEmail: gmail.accountEmail ?? env.SMTP_FROM_EMAIL ?? "",
      fromName: env.SMTP_FROM_NAME,
    };
  }

  if (smtp?.encryptedCredentials) {
    const creds = JSON.parse(decryptSecret(smtp.encryptedCredentials)) as SmtpCredentials;
    return {
      provider: new SmtpEmailProvider(creds),
      fromEmail: creds.fromEmail,
      fromName: creds.fromName ?? env.SMTP_FROM_NAME,
    };
  }

  if (env.SMTP_HOST && env.SMTP_FROM_EMAIL) {
    const creds: SmtpCredentials = {
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      username: env.SMTP_USERNAME,
      password: env.SMTP_PASSWORD,
      secure: env.SMTP_PORT === 465,
      fromEmail: env.SMTP_FROM_EMAIL,
      fromName: env.SMTP_FROM_NAME,
    };
    return {
      provider: new SmtpEmailProvider(creds),
      fromEmail: creds.fromEmail,
      fromName: creds.fromName ?? env.SMTP_FROM_NAME,
    };
  }

  return {
    provider: new DevSinkEmailProvider(),
    fromEmail: env.SMTP_FROM_EMAIL ?? "no-reply@agentic-ats.local",
    fromName: env.SMTP_FROM_NAME,
  };
}

export { getGoogleAccessToken };
