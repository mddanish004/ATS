import { getAuth } from "@/server/auth/auth";

export async function GET(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  return getAuth().handler().GET(request, context);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  return getAuth().handler().POST(request, context);
}
