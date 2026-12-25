import { apiRoute, jsonOk, parseJson } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import {
  candidateUpdateSchema,
  deleteCandidateData,
  getCandidateDetails,
  updateCandidate,
} from "@/server/services/candidates-service";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "view_candidates");
    const { id } = await context.params;
    const data = await getCandidateDetails(staff, id);
    return jsonOk(data, { requestId });
  });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "view_candidates");
    const { id } = await context.params;
    const input = await parseJson(request, candidateUpdateSchema);
    const candidate = await updateCandidate(staff, id, input);
    return jsonOk(candidate, { requestId });
  });
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "manage_org");
    const { id } = await context.params;
    const data = await deleteCandidateData(staff, id);
    return jsonOk(data, { requestId });
  });
}
