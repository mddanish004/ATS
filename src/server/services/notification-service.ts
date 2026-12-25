import "server-only";

import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { notifications, users } from "@/db/schema";
import { errors } from "@/lib/errors";
import type { StaffContext } from "@/server/auth/guards";
import { withOrgTx, type Tx } from "@/server/db";

export async function createNotificationTx(
  tx: Tx,
  input: {
    organizationId: string;
    userId: string;
    title: string;
    message: string;
    notificationType?: string;
    relatedEntityType?: string | null;
    relatedEntityId?: string | null;
  },
): Promise<void> {
  await tx.insert(notifications).values({
    organizationId: input.organizationId,
    userId: input.userId,
    title: input.title.slice(0, 255),
    message: input.message.slice(0, 2000),
    notificationType: input.notificationType ?? "info",
    relatedEntityType: input.relatedEntityType ?? null,
    relatedEntityId: input.relatedEntityId ?? null,
  });
}

/** Notify active admin/recruiter members, plus an optional hiring manager. */
export async function notifyRecruiters(
  organizationId: string,
  input: {
    title: string;
    message: string;
    notificationType?: string;
    hiringManagerId?: string | null;
    relatedEntityType?: string | null;
    relatedEntityId?: string | null;
  },
): Promise<number> {
  return withOrgTx(organizationId, async (tx) => {
    const roleFilter = or(
      inArray(users.role, ["admin", "recruiter"]),
      input.hiringManagerId ? eq(users.id, input.hiringManagerId) : undefined,
    );
    const staff = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.organizationId, organizationId), eq(users.isActive, true), roleFilter));
    for (const member of staff) {
      await createNotificationTx(tx, {
        organizationId,
        userId: member.id,
        title: input.title,
        message: input.message,
        notificationType: input.notificationType,
        relatedEntityType: input.relatedEntityType,
        relatedEntityId: input.relatedEntityId,
      });
    }
    return staff.length;
  });
}

export async function listNotifications(staff: StaffContext, limit = 30) {
  return withOrgTx(staff.organizationId, async (tx) => {
    return tx
      .select()
      .from(notifications)
      .where(and(eq(notifications.organizationId, staff.organizationId), eq(notifications.userId, staff.userId)))
      .orderBy(desc(notifications.createdAt))
      .limit(limit);
  });
}

export async function countUnreadNotifications(staff: StaffContext): Promise<number> {
  const rows = await withOrgTx(staff.organizationId, async (tx) => {
    return tx
      .select({ n: sql<number>`count(*)::int` })
      .from(notifications)
      .where(
        and(
          eq(notifications.organizationId, staff.organizationId),
          eq(notifications.userId, staff.userId),
          eq(notifications.isRead, false),
        ),
      );
  });
  return rows[0]?.n ?? 0;
}

export async function markNotificationRead(staff: StaffContext, notificationId: string) {
  return withOrgTx(staff.organizationId, async (tx) => {
    const [row] = await tx
      .update(notifications)
      .set({ isRead: true })
      .where(
        and(
          eq(notifications.organizationId, staff.organizationId),
          eq(notifications.userId, staff.userId),
          eq(notifications.id, notificationId),
        ),
      )
      .returning();
    if (!row) throw errors.notFound("Notification");
    return row;
  });
}

export async function markAllNotificationsRead(staff: StaffContext): Promise<void> {
  await withOrgTx(staff.organizationId, async (tx) => {
    await tx
      .update(notifications)
      .set({ isRead: true })
      .where(
        and(
          eq(notifications.organizationId, staff.organizationId),
          eq(notifications.userId, staff.userId),
          eq(notifications.isRead, false),
        ),
      );
  });
}
