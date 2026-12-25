import { getEnv } from "@/lib/env";
import { apiRoute, jsonOk, paginationMeta, parseJson } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { createInvitation, inviteStaffSchema, listInvitations } from "@/server/services/auth-service";

export async function GET(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "manage_users");
    const data = await listInvitations(staff);
    return jsonOk(data, { requestId, meta: paginationMeta(1, data.length || 1, data.length) });
  });
}

export async function POST(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "manage_users");
    const input = await parseJson(request, inviteStaffSchema);
    const data = await createInvitation(staff, input, getEnv().APP_URL);
    return jsonOk(data, { requestId, status: 201 });
  });
}
