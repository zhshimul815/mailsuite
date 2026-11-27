"use client";

import { useEffect, useState } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

interface Stats {
  totals: { mailboxes: number; users: number; domains: number; messagesStored: number; bookings: number; sent: number; failed: number; received: number };
  delivery: Record<string, number>;
  rates: { deliveryRate: number | null; bounceRate: number | null; complaintRate: number | null };
  perDay: { day: string; in_count: number; out_count: number; failures: number }[];
  storageBytes: number;
  meters: { name: string; limit: number; unit: string; note: string }[];
  recentFailures: { id: string; provider: string | null; error: string | null; created_at: number }[];
}

export default function AdminOverviewPage() {
  const [stats, setStats] = useState<Stats | null>(null);
  useEffect(() => {
    fetch("/api/admin/stats?days=30").then((r) => r.json()).then(setStats).catch(() => undefined);
  }, []);

  if (!stats) {
    return <div className="space-y-4 p-6"><Skeleton className="h-8 w-48" /><div className="grid gap-4 sm:grid-cols-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-24" />)}</div><Skeleton className="h-64" /></div>;
  }

  const cards = [
    { label: "Received (30d)", value: stats.totals.received },
    { label: "Sent (30d)", value: stats.totals.sent },
    { label: "Send failures (30d)", value: stats.totals.failed },
    { label: "Bookings (30d)", value: stats.totals.bookings },
    { label: "Active mailboxes", value: stats.totals.mailboxes },
    { label: "Team members", value: stats.totals.users },
    { label: "Domains", value: stats.totals.domains },
    { label: "Messages stored", value: stats.totals.messagesStored },
  ];

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <h1 className="text-xl font-semibold tracking-tight">Overview</h1>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((c, i) => (
          <Card key={c.label} className="ms-fade-in" style={{ animationDelay: `${i * 30}ms` }}>
            <CardContent className="p-4">
              <p className="text-2xl font-bold tabular-nums">{c.value.toLocaleString()}</p>
              <p className="text-xs text-muted-foreground">{c.label}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Mail volume</CardTitle><CardDescription>Inbound vs outbound, last 30 days.</CardDescription></CardHeader>
        <CardContent className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={stats.perDay}>
              <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
              <XAxis dataKey="day" tick={{ fontSize: 11 }} tickFormatter={(d: string) => d.slice(5)} />
              <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
              <Tooltip />
              <Area type="monotone" dataKey="in_count" name="Received" stroke="#0f766e" fill="#0f766e" fillOpacity={0.25} />
              <Area type="monotone" dataKey="out_count" name="Sent" stroke="#2563eb" fill="#2563eb" fillOpacity={0.2} />
              <Area type="monotone" dataKey="failures" name="Failures" stroke="#dc2626" fill="#dc2626" fillOpacity={0.15} />
            </AreaChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Delivery health</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <Row label="Delivered" value={stats.delivery.delivered} />
            <Row label="Bounced" value={stats.delivery.bounced} />
            <Row label="Complaints" value={stats.delivery.complained} />
            <Row label="Delayed" value={stats.delivery.delayed} />
            <Row label="Delivery rate" value={stats.rates.deliveryRate === null ? "—" : `${stats.rates.deliveryRate}%`} />
            <Row label="Bounce rate" value={stats.rates.bounceRate === null ? "—" : `${stats.rates.bounceRate}%`} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Free-tier meters</CardTitle><CardDescription>Cloudflare free plan limits (PLAN §15).</CardDescription></CardHeader>
          <CardContent className="space-y-3">
            {stats.meters.map((m) => (
              <div key={m.name} className="text-sm">
                <p className="font-medium">{m.name} <span className="font-normal text-muted-foreground">— {m.unit}</span></p>
                <p className="text-xs text-muted-foreground">{m.note}</p>
              </div>
            ))}
            <p className="text-xs text-muted-foreground">Message data tracked locally: {(stats.storageBytes / 1024).toFixed(1)} KB across messages + attachments.</p>
          </CardContent>
        </Card>
      </div>

      {stats.recentFailures.length > 0 && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Recent send failures</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {stats.recentFailures.map((f) => (
              <p key={f.id} className="rounded-lg bg-destructive/5 px-3 py-2 text-sm">
                <span className="font-medium capitalize">{f.provider ?? "provider"}</span>{" "}
                <span className="text-muted-foreground">{new Date(f.created_at).toLocaleString()} — {f.error ?? "unknown error"}</span>
              </p>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="flex items-center justify-between border-b pb-1.5 last:border-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium tabular-nums">{typeof value === "number" ? value.toLocaleString() : value}</span>
    </div>
  );
}
