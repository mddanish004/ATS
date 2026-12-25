import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

type DateInput = Date | string | null | undefined;

export function formatDate(value: DateInput, opts: Intl.DateTimeFormatOptions = {}): string {
  if (!value) return "—";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeZone: "UTC",
    ...opts,
  }).format(d);
}

export function formatDateTime(value: DateInput): string {
  if (!value) return "—";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(d) + " UTC";
}

export function formatDateInput(value: DateInput): string {
  if (!value) return "";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 10);
}

export function formatDateTimeInput(value: DateInput): string {
  if (!value) return "";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 16);
}

export function formatRelative(value: DateInput): string {
  if (!value) return "—";
  const d = value instanceof Date ? value : new Date(value);
  const diff = d.getTime() - Date.now();
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (abs < 3_600_000) return rtf.format(Math.round(diff / 60_000), "minute");
  if (abs < 86_400_000) return rtf.format(Math.round(diff / 3_600_000), "hour");
  return rtf.format(Math.round(diff / 86_400_000), "day");
}

export function formatNumber(value: number | null | undefined, maximumFractionDigits = 0): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return new Intl.NumberFormat("en-US", { maximumFractionDigits }).format(value);
}

export function formatSalary(min: string | number | null, max: string | number | null): string | null {
  const lo = min !== null && min !== "" ? Number(min) : null;
  const hi = max !== null && max !== "" ? Number(max) : null;
  if (lo === null && hi === null) return null;
  const fmt = (n: number) => {
    if (n >= 10_000_000) return `₹${(n / 10_000_000).toFixed(1)}Cr`;
    if (n >= 100_000) return `₹${(n / 100_000).toFixed(1)}L`;
    return `₹${formatNumber(n)}`;
  };
  if (lo !== null && hi !== null) return `${fmt(lo)} – ${fmt(hi)}`;
  return lo !== null ? `From ${fmt(lo)}` : `Up to ${fmt(hi as number)}`;
}

export function stageLabel(stage: string): string {
  return stage
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function stageBadgeClass(stage: string): string {
  switch (stage) {
    case "applied":
      return "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-300";
    case "screening":
    case "resume_review":
    case "recruiter_review":
      return "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300";
    case "interview":
    case "technical_interview":
    case "final_interview":
    case "hiring_manager_review":
      return "border-violet-200 bg-violet-50 text-violet-800 dark:border-violet-900 dark:bg-violet-950 dark:text-violet-300";
    case "offer":
    case "offer_pending":
      return "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300";
    case "hired":
      return "border-green-300 bg-green-100 text-green-900 dark:border-green-800 dark:bg-green-950 dark:text-green-200";
    case "rejected":
      return "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300";
    case "withdrawn":
      return "border-zinc-200 bg-zinc-100 text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300";
    default:
      return "border-border bg-muted text-muted-foreground";
  }
}

export function statusBadgeClass(status: string): string {
  switch (status) {
    case "published":
    case "connected":
    case "completed":
    case "executed":
    case "approved":
    case "sent":
    case "parsed":
    case "hired":
      return "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300";
    case "draft":
    case "pending":
    case "pending_upload":
    case "uploaded":
    case "waiting_approval":
    case "running":
    case "processing":
    case "scheduled":
    case "paused":
    case "retry_scheduled":
      return "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300";
    case "failed":
    case "rejected":
    case "error":
    case "cancelled":
    case "expired":
    case "withdrawn":
    case "unreadable":
    case "disconnected":
      return "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300";
    case "active":
      return "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-300";
    case "closed":
    case "archived":
      return "border-zinc-200 bg-zinc-100 text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300";
    default:
      return "border-border bg-muted text-muted-foreground";
  }
}

export function scoreBadgeClass(score: number | string | null | undefined): string {
  if (score === null || score === undefined) return "border-border bg-muted text-muted-foreground";
  const n = Number(score);
  if (n >= 75) return "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300";
  if (n >= 50) return "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300";
  return "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300";
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function splitCommaList(value: string): string[] {
  return value
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function roleLabel(role: string): string {
  switch (role) {
    case "admin":
      return "HR Administrator";
    case "recruiter":
      return "Recruiter";
    case "hiring_manager":
      return "Hiring Manager";
    default:
      return role;
  }
}

export type ApiErrorPayload = { error?: { code?: string; message?: string; details?: unknown } };

export async function apiRequest<T = unknown>(
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<T> {
  const method = init.method ?? (init.body !== undefined ? "POST" : "GET");
  const res = await fetch(path, {
    method,
    headers: {
      ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(init.headers ?? {}),
    },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    credentials: "same-origin",
  });
  const json = (await res.json().catch(() => null)) as (T & { data?: T } & ApiErrorPayload) | null;
  if (!res.ok) {
    throw new Error(json?.error?.message ?? `Request failed (${res.status})`);
  }
  return (json && typeof json === "object" && "data" in json ? (json.data as T) : (json as T));
}

/** Wrapper for current time, kept out of component bodies for React Compiler purity checks. */
export function currentTimeMs(): number {
  return Date.now();
}

export function setActiveOrgCookie(orgId: string): void {
  document.cookie = `active_org=${encodeURIComponent(orgId)}; path=/; max-age=31536000; SameSite=Lax`;
}
