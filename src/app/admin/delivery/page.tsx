"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

interface Stats {
  delivery: Record<string, number>;
  rates: { deliveryRate: number | null; bounceRate: number | null; complaintRate: number | null };
  totals: { sent: number; failed: number };
}

export default function AdminDeliveryPage() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [events, setEvents] = useState<{ id: string; type: string; recipient: string | null; reason: string | null; created_at: number; provider_message_id: string | null }[]>([]);
  const [suppressions, setSuppressions] = useState<{ id: string; email: string; reason: string; created_at: number }[]>([]);

  useEffect(() => {
    fetch("/api/admin/stats?days=30").then((r) => r.json()).then(setStats).catch(() => undefined);
    fetch("/api/admin/delivery").then((r) => r.json()).then((d: { events: typeof events; suppressions: typeof suppressions }) => {
      setEvents(d.events ?? []);
      setSuppressions(d.suppressions ?? []);
    }).catch(() => undefined);
  }, []);

  if (!stats) return <div className="space-y-4 p-6"><Skeleton className="h-8 w-56" /><Skeleton className="h-40" /></div>;

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <h1 className="text-xl font-semibold tracking-tight">Delivery report</h1>
      <p className="max-w-2xl text-sm text-muted-foreground">
        From provider webhooks (Resend, SES via SNS). Cloudflare Email Sending exposes few post-send events — its messages stay at “sent” until the provider reports more. Delivery is not inbox placement.
      </p>
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: "Sent", value: stats.totals.sent },
          { label: "Delivered", value: stats.delivery.delivered ?? 0 },
          { label: "Bounced", value: stats.delivery.bounced ?? 0 },
          { label: "Complaints", value: stats.delivery.complained ?? 0 },
          { label: "Delivery rate", value: stats.rates.deliveryRate === null ? "—" : `${stats.rates.deliveryRate}%` },
          { label: "Bounce rate", value: stats.rates.bounceRate === null ? "—" : `${stats.rates.bounceRate}%` },
        ].map((c) => (
          <Card key={c.label}><CardContent className="p-4">
            <p className="text-2xl font-bold tabular-nums">{typeof c.value === "number" ? c.value.toLocaleString() : c.value}</p>
            <p className="text-xs text-muted-foreground">{c.label} (30d)</p>
          </CardContent></Card>
        ))}
      </div>

      <Tabs defaultValue="events">
        <TabsList>
          <TabsTrigger value="events">Events</TabsTrigger>
          <TabsTrigger value="suppressions">Suppression list ({suppressions.length})</TabsTrigger>
        </TabsList>
        <TabsContent value="events" className="mt-4">
          <Card><CardContent className="p-0">
            {events.length === 0 ? (
              <p className="p-6 text-sm text-muted-foreground">No delivery events yet. Configure the provider webhook (Providers & keys page) to start receiving them.</p>
            ) : (
              <ul className="divide-y">
                {events.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm">
                    <span className="font-medium capitalize">{e.type}</span>
                    <span>{e.recipient ?? "—"}</span>
                    <span className="text-muted-foreground">{e.reason ?? ""}</span>
                    <span className="ml-auto text-xs text-muted-foreground">{new Date(e.created_at).toLocaleString()}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent></Card>
        </TabsContent>
        <TabsContent value="suppressions" className="mt-4">
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">Suppressed addresses</CardTitle><CardDescription>Hard bounces and complaints are suppressed automatically. Sending to a suppressed address is blocked.</CardDescription></CardHeader>
            <CardContent className="space-y-2">
              {suppressions.length === 0 && <p className="text-sm text-muted-foreground">No suppressions.</p>}
              {suppressions.map((s) => (
                <div key={s.id} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
                  <span className="font-medium">{s.email}</span>
                  <span className="text-muted-foreground">{s.reason.replace("_", " ")} · {new Date(s.created_at).toLocaleDateString()}</span>
                  <button className="ml-auto text-xs text-primary underline" onClick={async () => {
                    await fetch("/api/admin/system", {
                      method: "POST", headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ action: "suppression.remove", id: s.id }),
                    });
                    setSuppressions((prev) => prev.filter((x) => x.id !== s.id));
                  }}>Remove</button>
                </div>
              ))}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
