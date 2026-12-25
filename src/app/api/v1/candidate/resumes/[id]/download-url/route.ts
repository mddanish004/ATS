import { apiRoute, jsonOk } from "@/server/http";
import { requireCandidate } from "@/server/auth/guards";
import { getResumeDownloadUrlForCandidate } from "@/server/services/resumes-service";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const ctx = await requireCandidate();
    const { id } = await context.params;
    const data = await getResumeDownloadUrlForCandidate(ctx.session, id);
    return jsonOk(data, { requestId });
  });
}
