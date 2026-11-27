"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Download, Loader2, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface SystemData {
  failedJobs: { id: string; queue: string; error: string; attempts: number; created_at: number }[];
  storage: { messages: { c: number; s: number }; attachments: { c: number; s: number } };
  tokens: { id: string; name: string; user_email: string; created_at: number; last_used_at: number | null }[];
  webhooks: { id: string; url: string; events: string; enabled: number }[];
  bindings: Record<string, boolean>;
}

export default function AdminSystemPage() {
  const [data, setData] = useState<SystemData | null>(null);
  const [webhookForm, setWebhookForm] = useState({ url: "", events: "mail.received,mail.sent,booking.created" });
  const [webhookSecret, setWebhookSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const d = await (await fetch("/api/admin/system")).json() as SystemData;
    setData(d);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function post(body: Record<string, unknown>) {
    const res = await fetch("/api/admin/system", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    return res.json() as Promise<Record<string, unknown>>;
  }

  if (!data) return <div className="flex h-64 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <h1 className="text-xl font-semibold tracking-tight">System</h1>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Bindings</CardTitle><CardDescription>What this Worker can see. Missing bindings disable the matching feature.</CardDescription></CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {Object.entries(data.bindings).map(([k, v]) => (
            <Badge key={k} variant={v ? "secondary" : "destructive"} className="gap-1">
              {v ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />} {k}
            </Badge>
          ))}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Storage</CardTitle></CardHeader>
          <CardContent className="space-y-1.5 text-sm">
            <p>Messages: {data.storage.messages.c.toLocaleString()} ({(data.storage.messages.s / 1024).toFixed(1)} KB metadata)</p>
            <p>Attachments: {data.storage.attachments.c.toLocaleString()} ({(data.storage.attachments.s / 1024 / 1024).toFixed(2)} MB in R2)</p>
            <p className="text-muted-foreground">Raw .eml files and attachments live in R2; D1 holds metadata + bodies. Back up with <code>wrangler d1 export</code> and an R2 sync (docs/deployment.md).</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Backup / export</CardTitle><CardDescription>Exports settings, domains, mailboxes, team and event types as JSON. Secrets and message bodies are not included.</CardDescription></CardHeader>
          <CardContent>
            <Button variant="outline" disabled={busy} onClick={async () => {
              setBusy(true);
              try {
                const res = await post({ action: "export" });
                const blob = new Blob([JSON.stringify(res.export, null, 2)], { type: "application/json" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url; a.download = "mailsuite-export.json"; a.click();
                URL.revokeObjectURL(url);
                toast.success("Export downloaded");
              } finally {
                setBusy(false);
              }
            }}><Download className="mr-2 h-4 w-4" /> Download export</Button>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Failed jobs</CardTitle><CardDescription>Queue jobs that exhausted retries land here.</CardDescription></CardHeader>
        <CardContent className="space-y-2">
          {data.failedJobs.length === 0 && <p className="text-sm text-muted-foreground">No failed jobs.</p>}
          {data.failedJobs.map((j) => (
            <div key={j.id} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
              <span className="font-medium">{j.queue}</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{j.error}</span>
              <span className="text-xs text-muted-foreground">{new Date(j.created_at).toLocaleString()}</span>
              <Button size="icon" variant="ghost" className="h-7 w-7" onClick={async () => { await post({ action: "failed_job.delete", id: j.id }); void load(); }}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Outbound webhooks</CardTitle><CardDescription>POSTed JSON with an HMAC-SHA256 signature header (X-MailSuite-Signature). Events: mail.received, mail.sent, mail.delivered, mail.bounced, booking.created, booking.cancelled.</CardDescription></CardHeader>
        <CardContent className="space-y-3">
          {data.webhooks.map((w) => (
            <div key={w.id} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate font-mono text-xs">{w.url}</span>
              <span className="text-xs text-muted-foreground">{JSON.parse(w.events).join(", ")}</span>
              <Button size="icon" variant="ghost" className="h-7 w-7" onClick={async () => { await post({ action: "webhook.delete", id: w.id }); void load(); }}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))}
          {webhookSecret && (
            <p className="break-all rounded-lg bg-amber-500/10 px-3 py-2 text-sm">Signing secret (shown once): <code>{webhookSecret}</code></p>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1.5"><Label>URL</Label><Input value={webhookForm.url} onChange={(e) => setWebhookForm({ ...webhookForm, url: e.target.value })} placeholder="https://example.com/hook" className="w-72" /></div>
            <div className="space-y-1.5"><Label>Events (comma separated)</Label><Input value={webhookForm.events} onChange={(e) => setWebhookForm({ ...webhookForm, events: e.target.value })} className="w-72" /></div>
            <Button variant="outline" disabled={!webhookForm.url} onClick={async () => {
              const res = await post({ action: "webhook.create", url: webhookForm.url, events: webhookForm.events.split(",").map((x) => x.trim()).filter(Boolean) });
              setWebhookSecret((res.secret as string) ?? null);
              setWebhookForm({ url: "", events: "mail.received,mail.sent,booking.created" });
              void load();
            }}><Plus className="mr-1.5 h-3.5 w-3.5" /> Add webhook</Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">API tokens (all users)</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {data.tokens.length === 0 && <p className="text-sm text-muted-foreground">No personal API tokens issued.</p>}
          {data.tokens.map((t) => (
            <div key={t.id} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
              <span className="font-medium">{t.name}</span>
              <span className="text-muted-foreground">{t.user_email}</span>
              <span className="ml-auto text-xs text-muted-foreground">{t.last_used_at ? `last used ${new Date(t.last_used_at).toLocaleDateString()}` : "never used"}</span>
              <Button size="sm" variant="ghost" className="text-destructive" onClick={async () => { await post({ action: "token.revoke", id: t.id }); void load(); }}>Revoke</Button>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
