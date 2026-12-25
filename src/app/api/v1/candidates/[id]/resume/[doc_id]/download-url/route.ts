import { apiRoute, jsonOk } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { getResumeDownloadUrlForStaff } from "@/server/services/resumes-service";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string; doc_id: string }> },
) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "view_candidates");
    const { id, doc_id } = await context.params;
    const data = await getResumeDownloadUrlForStaff(staff, id, doc_id);
    return jsonOk(data, { requestId });
  });
}
