import { apiRoute, jsonOk } from "@/server/http";
import { getSessionUser } from "@/server/auth/auth";
import { getAuthMe } from "@/server/services/auth-service";
import { errors } from "@/lib/errors";

export async function GET(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const session = await getSessionUser();
    if (!session) throw errors.unauthenticated();
    const data = await getAuthMe(session);
    return jsonOk(data, { requestId });
  });
}
