"use client";

import { useState } from "react";
import { LogOut } from "lucide-react";
import { authClient } from "@/lib/auth/client";

export function SignOutButton({ redirectTo = "/login", label = "Sign out" }: { redirectTo?: string; label?: string }) {
  const [busy, setBusy] = useState(false);
  async function signOut() {
    setBusy(true);
    try {
      await authClient.signOut();
    } catch {
      // redirect regardless
    }
    window.location.href = redirectTo;
  }
  return (
    <button
      type="button"
      onClick={signOut}
      disabled={busy}
      className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-50"
    >
      <LogOut className="h-3.5 w-3.5" /> {busy ? "Signing out…" : label}
    </button>
  );
}
