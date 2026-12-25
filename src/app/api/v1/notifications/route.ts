import { apiRoute, jsonOk } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { countUnreadNotifications, listNotifications } from "@/server/services/notification-service";

export async function GET(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request);
    const [items, unread] = await Promise.all([listNotifications(staff), countUnreadNotifications(staff)]);
    return jsonOk({ items, unread }, { requestId });
  });
}
