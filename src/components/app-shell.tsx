"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  Bell,
  Bot,
  Briefcase,
  CalendarDays,
  CheckSquare,
  GitBranch,
  LayoutDashboard,
  LogOut,
  Menu,
  Plug,
  Settings,
  Users,
  Workflow,
  X,
} from "lucide-react";
import { authClient } from "@/lib/auth/client";
import { roleLabel } from "@/lib/utils";
import { ThemeToggle } from "@/components/theme-toggle";

type NavItem = { href: string; label: string; icon: React.ComponentType<{ className?: string }> };

const ALL_NAV: Array<NavItem & { roles: string[] }> = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard, roles: ["admin", "recruiter", "hiring_manager"] },
  { href: "/jobs", label: "Jobs", icon: Briefcase, roles: ["admin", "recruiter", "hiring_manager"] },
  { href: "/candidates", label: "Candidates", icon: Users, roles: ["admin", "recruiter", "hiring_manager"] },
  { href: "/applications", label: "Applications", icon: GitBranch, roles: ["admin", "recruiter", "hiring_manager"] },
  { href: "/interviews", label: "Interviews", icon: CalendarDays, roles: ["admin", "recruiter", "hiring_manager"] },
  { href: "/copilot", label: "AI Copilot", icon: Bot, roles: ["admin", "recruiter", "hiring_manager"] },
  { href: "/approvals", label: "Approvals", icon: CheckSquare, roles: ["admin", "recruiter"] },
  { href: "/automations", label: "Automations", icon: Workflow, roles: ["admin", "recruiter"] },
  { href: "/analytics", label: "Analytics", icon: BarChart3, roles: ["admin", "recruiter", "hiring_manager"] },
  { href: "/integrations", label: "Integrations", icon: Plug, roles: ["admin"] },
  { href: "/settings", label: "Settings", icon: Settings, roles: ["admin"] },
];

export type ShellMembership = {
  organizationId: string;
  organizationName: string;
  role: string;
};

export function AppShell({
  children,
  fullName,
  email,
  role,
  organizationName,
  organizationId,
  memberships,
  unreadCount,
}: {
  children: ReactNode;
  fullName: string;
  email: string;
  role: string;
  organizationName: string;
  organizationId: string;
  memberships: ShellMembership[];
  unreadCount: number;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const nav = ALL_NAV.filter((item) => item.roles.includes(role));

  async function signOut() {
    setSigningOut(true);
    try {
      await authClient.signOut();
    } catch {
      // proceed to redirect even if the SDK reports an error
    }
    window.location.href = "/login";
  }

  function switchOrg(nextOrgId: string) {
    document.cookie = `active_org=${encodeURIComponent(nextOrgId)}; path=/; max-age=31536000; SameSite=Lax`;
    window.location.reload();
  }

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center justify-between border-b border-sidebar-border px-4">
        <Link href="/dashboard" onClick={() => setMobileOpen(false)} className="flex items-center gap-2 text-sm font-semibold tracking-tight">
          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-primary text-[11px] font-bold text-primary-foreground">A</span>
          Agentic ATS
        </Link>
        <button
          type="button"
          className="rounded-md p-1 text-muted-foreground hover:bg-muted lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-label="Close navigation"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="border-b border-sidebar-border px-4 py-3">
        {memberships.length > 1 ? (
          <label className="block space-y-1">
            <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Organization</span>
            <select
              className="h-8 w-full rounded-md border border-input bg-card px-2 text-xs text-foreground"
              value={organizationId}
              onChange={(e) => switchOrg(e.target.value)}
              aria-label="Switch organization"
            >
              {memberships.map((m) => (
                <option key={m.organizationId} value={m.organizationId}>
                  {m.organizationName}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <div>
            <p className="truncate text-sm font-medium">{organizationName}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{roleLabel(role)}</p>
          </div>
        )}
      </div>

      <nav className="flex-1 space-y-0.5 overflow-y-auto px-2 py-3" aria-label="Main navigation">
        {nav.map((item) => {
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              aria-current={active ? "page" : undefined}
              className={`flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors ${
                active ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
              }`}
            >
              <item.icon className="h-4 w-4 shrink-0" />
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-sidebar-border p-3">
        <div className="flex items-center gap-2.5 rounded-md px-1 py-1">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-foreground">
            {fullName.slice(0, 2).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium leading-tight">{fullName}</p>
            <p className="truncate text-xs text-muted-foreground">{email}</p>
          </div>
          <button
            type="button"
            onClick={signOut}
            disabled={signingOut}
            className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
            aria-label="Sign out"
            title="Sign out"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-background">
      <aside className="hidden w-60 shrink-0 border-r border-sidebar-border bg-sidebar lg:block">
        <div className="sticky top-0 h-screen">{sidebar}</div>
      </aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-black/40"
            aria-label="Close navigation overlay"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="absolute inset-y-0 left-0 w-64 border-r border-sidebar-border bg-sidebar shadow-lg">{sidebar}</aside>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-border bg-background/95 px-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="rounded-md p-1.5 text-muted-foreground hover:bg-muted lg:hidden"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="text-sm font-medium text-muted-foreground lg:hidden">Agentic ATS</span>
          </div>
          <div className="flex items-center gap-1">
            <ThemeToggle />
            <Link
              href="/notifications"
              className="relative rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ""}`}
              title="Notifications"
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 ? (
                <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              ) : null}
            </Link>
          </div>
        </header>
        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto w-full max-w-7xl space-y-6">{children}</div>
        </main>
      </div>
    </div>
  );
}
