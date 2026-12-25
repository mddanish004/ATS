import { apiRoute, jsonOk, parseJson } from "@/server/http";
import { getSessionUser } from "@/server/auth/auth";
import { createCandidateProfile, createCandidateProfileSchema } from "@/server/services/auth-service";
import { errors } from "@/lib/errors";

export async function POST(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const session = await getSessionUser();
    if (!session) throw errors.unauthenticated();
    const input = await parseJson(request, createCandidateProfileSchema);
    const data = await createCandidateProfile(session, input);
    return jsonOk(data, { requestId, status: 201 });
  });
}
