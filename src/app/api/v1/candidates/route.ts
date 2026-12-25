import { apiRoute, jsonOk, paginationMeta, parseJson, parseQuery } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import {
  candidateCreateSchema,
  candidateListQuerySchema,
  createCandidate,
  listCandidates,
} from "@/server/services/candidates-service";

export async function GET(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "view_candidates");
    const query = parseQuery(request, candidateListQuerySchema);
    const result = await listCandidates(staff, query);
    return jsonOk(result.items, {
      requestId,
      meta: paginationMeta(result.page, result.pageSize, result.total),
    });
  });
}

export async function POST(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "view_candidates");
    const input = await parseJson(request, candidateCreateSchema);
    const candidate = await createCandidate(staff, input);
    return jsonOk(candidate, { requestId, status: 201 });
  });
}
