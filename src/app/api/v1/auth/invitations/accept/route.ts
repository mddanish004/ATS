import { z } from "zod";
import { apiRoute, jsonOk, parseJson } from "@/server/http";
import { getSessionUser } from "@/server/auth/auth";
import { acceptInvitation } from "@/server/services/auth-service";
import { errors } from "@/lib/errors";

const schema = z.object({ token: z.string().trim().min(10).max(500) });

export async function POST(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const session = await getSessionUser();
    if (!session) throw errors.unauthenticated();
    const { token } = await parseJson(request, schema);
    const data = await acceptInvitation(session, token);
    return jsonOk(data, { requestId });
  });
}
