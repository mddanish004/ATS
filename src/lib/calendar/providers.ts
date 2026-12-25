import "server-only";

import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { integrations } from "@/db/schema";
import { decryptSecret } from "@/lib/crypto";
import { getEnv } from "@/lib/env";
import { errors } from "@/lib/errors";
import { getGoogleAccessToken } from "@/lib/email/providers";
import type { AvailabilityRequest, CalendarEventInput, CalendarProvider, TimeSlot } from "@/lib/calendar/types";
import { withOrgTx } from "@/server/db";

/** Dev/test calendar provider: weekday 09:00-17:00 UTC hourly slots, local event IDs. */
export class DevCalendarProvider implements CalendarProvider {
  readonly name = "dev-calendar";

  async getAvailability(request: AvailabilityRequest): Promise<TimeSlot[]> {
    const start = new Date(request.startDate);
    const end = new Date(request.endDate);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      throw errors.validation("Invalid availability range");
    }
    const slots: TimeSlot[] = [];
    const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
    const limit = new Date(Math.min(end.getTime(), start.getTime() + 14 * 86_400_000));
    while (cursor < limit && slots.length < 60) {
      const day = cursor.getUTCDay();
      if (day !== 0 && day !== 6) {
        for (let hour = 9; hour < 17 && slots.length < 60; hour += 1) {
          const s = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth(), cursor.getUTCDate(), hour));
          if (s < start) continue;
          const e = new Date(s.getTime() + 60 * 60 * 1000);
          if (e > end) break;
          slots.push({ start: s.toISOString(), end: e.toISOString() });
        }
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return slots;
  }

  async createEvent(event: CalendarEventInput): Promise<string> {
    void event;
    return `dev-event-${crypto.randomUUID()}`;
  }

  async updateEvent(eventId: string, event: CalendarEventInput): Promise<void> {
    void eventId;
    void event;
  }

  async cancelEvent(eventId: string): Promise<void> {
    void eventId;
  }
}

type GoogleCalendarCredentials = {
  refreshToken?: string;
  accessToken?: string;
  expiresAt?: number;
  email?: string;
};

type FreeBusyResponse = {
  calendars?: Record<string, { busy?: Array<{ start: string; end: string }> }>;
};

export class GoogleCalendarProvider implements CalendarProvider {
  readonly name = "google-calendar";
  private readonly credentials: GoogleCalendarCredentials;

  constructor(credentials: GoogleCalendarCredentials) {
    this.credentials = credentials;
  }

  private async headers() {
    const token = await getGoogleAccessToken(this.credentials);
    return { Authorization: `Bearer ${token}`, "content-type": "application/json" };
  }

  async getAvailability(request: AvailabilityRequest): Promise<TimeSlot[]> {
    const res = await fetch("https://www.googleapis.com/calendar/v3/freebusy", {
      method: "POST",
      headers: await this.headers(),
      body: JSON.stringify({
        timeMin: new Date(request.startDate).toISOString(),
        timeMax: new Date(request.endDate).toISOString(),
        timeZone: request.timezone,
        items: [{ id: "primary" }],
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw errors.upstream(`Google Calendar freebusy failed (${res.status})`);
    const json = (await res.json()) as FreeBusyResponse;
    const busy = json.calendars?.primary?.busy ?? [];
    // Propose weekday hourly slots not overlapping busy periods.
    const slots: TimeSlot[] = [];
    const start = new Date(request.startDate);
    const end = new Date(request.endDate);
    const cursor = new Date(start);
    let guard = 0;
    while (cursor < end && slots.length < 40 && guard < 500) {
      guard += 1;
      const day = cursor.getUTCDay();
      const hour = cursor.getUTCHours();
      if (day !== 0 && day !== 6 && hour >= 9 && hour < 17) {
        const s = cursor.toISOString();
        const e = new Date(cursor.getTime() + 60 * 60 * 1000).toISOString();
        const overlaps = busy.some((b) => new Date(b.start) < new Date(e) && new Date(b.end) > new Date(s));
        if (!overlaps) slots.push({ start: s, end: e });
      }
      cursor.setUTCHours(cursor.getUTCHours() + 1);
    }
    return slots;
  }

  async createEvent(event: CalendarEventInput): Promise<string> {
    const res = await fetch("https://www.googleapis.com/calendar/v3/calendars/primary/events", {
      method: "POST",
      headers: await this.headers(),
      body: JSON.stringify({
        summary: event.title,
        description: event.description,
        start: { dateTime: event.start, timeZone: event.timezone },
        end: { dateTime: event.end, timeZone: event.timezone },
        attendees: event.attendees.map((email) => ({ email })),
        ...(event.location ? { location: event.location } : {}),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw errors.upstream(`Google Calendar event creation failed (${res.status})`);
    const json = (await res.json()) as { id?: string };
    if (!json.id) throw errors.upstream("Google Calendar returned no event id");
    return json.id;
  }

  async updateEvent(eventId: string, event: CalendarEventInput): Promise<void> {
    const res = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`,
      {
        method: "PATCH",
        headers: await this.headers(),
        body: JSON.stringify({
          summary: event.title,
          description: event.description,
          start: { dateTime: event.start, timeZone: event.timezone },
          end: { dateTime: event.end, timeZone: event.timezone },
          attendees: event.attendees.map((email) => ({ email })),
        }),
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!res.ok) throw errors.upstream(`Google Calendar event update failed (${res.status})`);
  }

  async cancelEvent(eventId: string): Promise<void> {
    const res = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`,
      {
        method: "DELETE",
        headers: await this.headers(),
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!res.ok && res.status !== 404) {
      throw errors.upstream(`Google Calendar event cancellation failed (${res.status})`);
    }
  }
}

export async function getCalendarProviderForOrg(orgId: string): Promise<CalendarProvider> {
  const env = getEnv();
  if (
    env.GOOGLE_CALENDAR_ENABLED &&
    env.GOOGLE_CLIENT_ID &&
    env.GOOGLE_CLIENT_SECRET &&
    env.GOOGLE_REDIRECT_URI
  ) {
    const rows = await withOrgTx(orgId, async (tx) => {
      return tx
        .select()
        .from(integrations)
        .where(
          and(
            eq(integrations.organizationId, orgId),
            eq(integrations.provider, "google_calendar"),
            eq(integrations.connectionStatus, "connected"),
          ),
        )
        .limit(1);
    });
    const row = rows[0];
    if (row?.encryptedCredentials) {
      const creds = JSON.parse(decryptSecret(row.encryptedCredentials)) as GoogleCalendarCredentials;
      return new GoogleCalendarProvider(creds);
    }
  }
  return new DevCalendarProvider();
}
