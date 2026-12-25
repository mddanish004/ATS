import { NextResponse } from "next/server";
import { apiRoute } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { getGoogleConnectUrl } from "@/server/services/integrations-service";

export async function GET(request: Request) {
  return apiRoute(request, async () => {
    const staff = await requireStaff(request, "configure_integrations");
    const url = new URL(request.url);
    const { url: connectUrl } = await getGoogleConnectUrl(staff, url.searchParams.get("provider") ?? "");
    return NextResponse.redirect(connectUrl, 302);
  });
}
