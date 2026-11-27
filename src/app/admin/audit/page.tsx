"use client";

import { useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

interface Entry { id: string; user_email: string | null; action: string; target_type: string | null; target_id: string | null; meta: string | null; created_at: number }

export default function AdminAuditPage() {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  useEffect(() => {
    fetch("/api/admin/audit?limit=150").then((r) => r.json()).then((d: { entries: Entry[] }) => setEntries(d.entries ?? [])).catch(() => setEntries([]));
  }, []);
  return (
    <div className="space-y-4 p-4 sm:p-6">
      <h1 className="text-xl font-semibold tracking-tight">Audit log</h1>
      <p className="text-sm text-muted-foreground">Admin actions: logins are OTP-based; setup, domain, provider, team and mailbox changes are recorded here.</p>
      {!entries ? (
        <div className="space-y-2">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-10" />)}</div>
      ) : (
        <Card><CardContent className="p-0">
          <ul className="divide-y">
            {entries.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm ms-fade-in">
                <span className="font-mono text-xs font-medium">{e.action}</span>
                <span className="text-muted-foreground">{e.user_email ?? "system"}</span>
                {e.target_type && <span className="text-muted-foreground">→ {e.target_type}</span>}
                <span className="ml-auto text-xs text-muted-foreground">{new Date(e.created_at).toLocaleString()}</span>
              </li>
            ))}
            {entries.length === 0 && <li className="px-4 py-6 text-sm text-muted-foreground">No audit entries yet.</li>}
          </ul>
        </CardContent></Card>
      )}
    </div>
  );
}
