"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck } from "lucide-react";
import { Badge, Button, Card, CardContent, EmptyState } from "@/components/ui";
import { apiRequest, formatRelative } from "@/lib/utils";

export type NotificationItem = {
  id: string;
  title: string;
  message: string;
  notificationType: string;
  isRead: boolean;
  relatedEntityType: string | null;
  relatedEntityId: string | null;
  createdAt: string;
};

export function NotificationsList({ items: initial }: { items: NotificationItem[] }) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const unread = items.filter((i) => !i.isRead).length;

  async function markRead(id: string) {
    setBusy(id);
    try {
      await apiRequest(`/api/v1/notifications/${id}/read`, { method: "POST", body: {} });
      setItems((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  async function markAll() {
    setBusy("all");
    try {
      await apiRequest("/api/v1/notifications/read-all", { method: "POST", body: {} });
      setItems((prev) => prev.map((n) => ({ ...n, isRead: true })));
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  function entityLink(n: NotificationItem): string | null {
    if (n.relatedEntityType === "approval_request") return "/approvals";
    if (n.relatedEntityType === "interview" && n.relatedEntityId) return `/interviews/${n.relatedEntityId}`;
    if (n.relatedEntityType === "application") return "/applications";
    if (n.relatedEntityType === "candidate" && n.relatedEntityId) return `/candidates/${n.relatedEntityId}`;
    return null;
  }

  if (items.length === 0) {
    return (
      <Card>
        <CardContent>
          <EmptyState icon={<Bell className="h-5 w-5" />} title="No notifications" description="Updates about new applications, interviews, feedback and approvals appear here." />
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{unread} unread notification{unread === 1 ? "" : "s"}</p>
        {unread > 0 ? (
          <Button variant="outline" size="sm" onClick={markAll} disabled={busy !== null}>
            <CheckCheck className="h-3.5 w-3.5" /> {busy === "all" ? "Marking…" : "Mark all read"}
          </Button>
        ) : null}
      </div>
      <Card>
        <CardContent className="p-0">
          <ul className="divide-y divide-border">
            {items.map((n) => {
              const href = entityLink(n);
              return (
                <li key={n.id} className={`flex flex-wrap items-start justify-between gap-3 px-5 py-4 ${n.isRead ? "" : "bg-muted/30"}`}>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-medium">{n.title}</p>
                      <Badge>{n.notificationType.replace(/_/g, " ")}</Badge>
                      {!n.isRead ? <Badge className="border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-300">New</Badge> : null}
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">{n.message}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{formatRelative(n.createdAt)}</p>
                    {href ? <Link href={href} className="mt-1.5 inline-block text-xs font-medium underline">Open</Link> : null}
                  </div>
                  {!n.isRead ? (
                    <Button size="sm" variant="outline" onClick={() => markRead(n.id)} disabled={busy !== null}>
                      {busy === n.id ? "Marking…" : "Mark read"}
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
