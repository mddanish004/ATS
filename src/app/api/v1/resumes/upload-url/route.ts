import { after } from "next/server";
import { apiRoute, jsonOk, parseJson } from "@/server/http";
import { errors, isAppError } from "@/lib/errors";
import { getSessionUser } from "@/server/auth/auth";
import { requireCandidate, requireStaff } from "@/server/auth/guards";
import { uploadUrlSchema, requestUploadUrlForCandidate, requestUploadUrlForStaff } from "@/server/services/resumes-service";

export async function POST(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const session = await getSessionUser();
    if (!session) throw errors.unauthenticated();
    const input = await parseJson(request, uploadUrlSchema);

    let staff = null;
    try {
      staff = await requireStaff(request, "view_candidates");
    } catch (err) {
      if (!isAppError(err) || !["FORBIDDEN", "ORGANIZATION_REQUIRED"].includes(err.code)) throw err;
    }

    if (staff) {
      if (!input.candidateId) throw errors.validation("candidateId is required when uploading as staff");
      const data = await requestUploadUrlForStaff(staff, input);
      return jsonOk(data, { requestId, status: 201 });
    }
    const ctx = await requireCandidate();
    const data = await requestUploadUrlForCandidate(ctx.session, input);
    void after;
    return jsonOk(data, { requestId, status: 201 });
  });
}
