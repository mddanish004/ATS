import { apiRoute, jsonOk } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { markAllNotificationsRead } from "@/server/services/notification-service";

export async function POST(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request);
    await markAllNotificationsRead(staff);
    return jsonOk({ ok: true }, { requestId });
  });
}
