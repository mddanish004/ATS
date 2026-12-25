import "server-only";

import { createNeonAuth } from "@neon/auth/next/server";
import { getEnv } from "@/lib/env";

type AuthInstance = ReturnType<typeof createNeonAuth>;

const globalForAuth = globalThis as unknown as { __atsAuth?: AuthInstance };

export function getAuth(): AuthInstance {
  if (!globalForAuth.__atsAuth) {
    const env = getEnv();
    globalForAuth.__atsAuth = createNeonAuth({
      baseUrl: env.NEON_AUTH_BASE_URL,
      cookies: {
        secret: env.NEON_AUTH_COOKIE_SECRET,
        sessionDataTtl: 60,
      },
      logLevel: "warn",
    });
  }
  return globalForAuth.__atsAuth;
}

export type SessionUser = {
  authUserId: string;
  email: string;
  name: string;
  emailVerified: boolean;
};

type RawSession = {
  user?: {
    id?: string;
    email?: string;
    name?: string;
    emailVerified?: boolean;
  } | null;
} | null;

/**
 * Reads the current Neon Auth session (server-verified) and normalizes the user.
 * Returns null for signed-out or invalid sessions.
 */
export async function getSessionUser(): Promise<SessionUser | null> {
  try {
    const result = (await getAuth().getSession()) as {
      data?: RawSession;
      error?: unknown;
    };
    if (result.error) return null;
    const user = result.data?.user;
    if (!user?.id || !user.email) return null;
    return {
      authUserId: user.id,
      email: user.email.toLowerCase(),
      name: user.name ?? "",
      emailVerified: Boolean(user.emailVerified),
    };
  } catch (err) {
    console.error("[auth] getSession failed", err instanceof Error ? err.message : "unknown");
    return null;
  }
}
