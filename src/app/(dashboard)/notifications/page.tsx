import { NotificationsList } from "@/components/notifications-list";
import { PageHeader } from "@/components/ui";
import { requireStaffPage } from "@/server/auth/page-guards";
import { listNotifications } from "@/server/services/notification-service";

export const metadata = { title: "Notifications" };

export default async function NotificationsPage() {
  const staff = await requireStaffPage();
  const items = await listNotifications(staff, 60);
  return (
    <>
      <PageHeader title="Notifications" description="Internal alerts about applications, interviews, feedback and approvals waiting for you." />
      <NotificationsList
        items={items.map((n) => ({
          id: n.id,
          title: n.title,
          message: n.message,
          notificationType: n.notificationType,
          isRead: n.isRead,
          relatedEntityType: n.relatedEntityType,
          relatedEntityId: n.relatedEntityId,
          createdAt: new Date(n.createdAt).toISOString(),
        }))}
      />
    </>
  );
}
