import { NextResponse } from "next/server";
import type { ZodType } from "zod";
import { AppError, errors } from "@/lib/errors";
import { getEnv } from "@/lib/env";

export type RouteContext = { requestId: string; ip: string | null };

export function clientIp(request: Request): string | null {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || null;
  return request.headers.get("x-real-ip");
}

export function requestOrigin(request: Request): string {
  const forwardedHost = request.headers.get("x-forwarded-host");
  const proto = request.headers.get("x-forwarded-proto") ?? "https";
  if (forwardedHost) return `${proto}://${forwardedHost.split(",")[0]?.trim()}`;
  try {
    return new URL(request.url).origin;
  } catch {
    return "";
  }
}

function allowedOrigins(request: Request): Set<string> {
  const origins = new Set<string>();
  try {
    origins.add(new URL(getEnv().APP_URL).origin);
  } catch {
    // APP_URL validated by env schema
  }
  const reqOrigin = requestOrigin(request);
  if (reqOrigin) origins.add(reqOrigin);
  if (process.env.VERCEL_URL) origins.add(`https://${process.env.VERCEL_URL}`);
  const host = request.headers.get("host");
  if (host) {
    origins.add(`https://${host}`);
    origins.add(`http://${host}`);
  }
  return origins;
}

/**
 * CSRF protection for cookie-authenticated state-changing requests:
 * the Origin header must be present and match the app or request origin.
 */
export function assertSameOrigin(request: Request): void {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method.toUpperCase())) return;
  const origin = request.headers.get("origin");
  if (!origin) {
    throw errors.forbidden("Missing Origin header on state-changing request");
  }
  if (!allowedOrigins(request).has(origin)) {
    throw errors.forbidden("Request origin is not allowed");
  }
}

export function jsonOk<T>(
  data: T,
  opts: { status?: number; requestId: string; meta?: Record<string, unknown>; headers?: HeadersInit },
): NextResponse {
  const body: Record<string, unknown> = { data };
  if (opts.meta) body.meta = opts.meta;
  return NextResponse.json(body, {
    status: opts.status ?? 200,
    headers: { "x-request-id": opts.requestId, ...(opts.headers ?? {}) },
  });
}

export function jsonError(err: unknown, requestId: string): NextResponse {
  if (err instanceof AppError) {
    return NextResponse.json(
      {
        error: {
          code: err.code,
          message: err.message,
          details: err.details,
          request_id: requestId,
        },
      },
      { status: err.status, headers: { "x-request-id": requestId } },
    );
  }
  // Zod errors thrown outside parse helpers
  if (err && typeof err === "object" && "issues" in err) {
    const issues = (err as { issues: unknown }).issues;
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid input",
          details: { issues },
          request_id: requestId,
        },
      },
      { status: 422, headers: { "x-request-id": requestId } },
    );
  }
  console.error("[api] unhandled error", requestId, err);
  return NextResponse.json(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "Unexpected server error",
        details: {},
        request_id: requestId,
      },
    },
    { status: 500, headers: { "x-request-id": requestId } },
  );
}

export async function apiRoute(
  request: Request,
  handler: (ctx: RouteContext) => Promise<Response>,
): Promise<Response> {
  const requestId = crypto.randomUUID();
  try {
    assertSameOrigin(request);
    const response = await handler({ requestId, ip: clientIp(request) });
    response.headers.set("x-request-id", requestId);
    return response;
  } catch (err) {
    return jsonError(err, requestId);
  }
}

export async function parseJson<T>(request: Request, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw errors.validation("Request body must be valid JSON");
  }
  return parseWith(schema, raw);
}

export function parseWith<T>(schema: ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError("VALIDATION_ERROR", "Invalid input", {
      issues: parsed.error.issues.map((i) => ({
        path: i.path.join("."),
        message: i.message,
      })),
    });
  }
  return parsed.data;
}

export function parseQuery<T>(request: Request, schema: ZodType<T>): T {
  const url = new URL(request.url);
  const raw: Record<string, string> = {};
  for (const [key, value] of url.searchParams.entries()) {
    if (!(key in raw)) raw[key] = value;
  }
  return parseWith(schema, raw);
}

export function parsePagination(url: URL): { page: number; pageSize: number; offset: number } {
  const page = Math.max(1, Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1);
  const rawSize = Number.parseInt(url.searchParams.get("pageSize") ?? "20", 10) || 20;
  const pageSize = Math.min(100, Math.max(1, rawSize));
  return { page, pageSize, offset: (page - 1) * pageSize };
}

export function paginationMeta(page: number, pageSize: number, total: number) {
  return { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}
