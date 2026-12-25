import { getAuth } from "@/server/auth/auth";

const neonAuthMiddleware = getAuth().middleware({
  loginUrl: "/login",
});

/**
 * Next.js 16 Proxy (formerly middleware). It only performs coarse signed-out
 * redirects; every page, Server Action and route handler re-checks session,
 * role and organization membership server-side.
 *
 * Workflow internal paths (/.well-known/workflow/*) are excluded from the matcher.
 */
export function proxy(request: Parameters<typeof neonAuthMiddleware>[0]) {
  return neonAuthMiddleware(request);
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/jobs/:path*",
    "/candidates/:path*",
    "/applications/:path*",
    "/interviews/:path*",
    "/copilot/:path*",
    "/approvals/:path*",
    "/automations/:path*",
    "/analytics/:path*",
    "/integrations/:path*",
    "/settings/:path*",
    "/onboarding",
    "/notifications/:path*",
  ],
};
