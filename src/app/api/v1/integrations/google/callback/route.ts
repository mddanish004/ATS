import { NextResponse } from "next/server";
import { getEnv } from "@/lib/env";
import { getSessionUser } from "@/server/auth/auth";
import { handleGoogleCallback } from "@/server/services/integrations-service";

export async function GET(request: Request) {
  const base = getEnv().APP_URL.replace(/\/$/, "");
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const error = url.searchParams.get("error");
  if (error) {
    return NextResponse.redirect(`${base}/integrations?error=${encodeURIComponent(error.slice(0, 60))}`, 302);
  }
  if (!code || !state) {
    return NextResponse.redirect(`${base}/integrations?error=missing_parameters`, 302);
  }
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.redirect(`${base}/login?next=/integrations`, 302);
  }
  try {
    const result = await handleGoogleCallback(session, { code, state });
    return NextResponse.redirect(`${base}/integrations?connected=${result.provider}`, 302);
  } catch (err) {
    console.error("[integrations] OAuth callback failed", err instanceof Error ? err.message : "unknown");
    return NextResponse.redirect(`${base}/integrations?error=connection_failed`, 302);
  }
}
