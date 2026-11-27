"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Plus, Send, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface CatalogueItem { id: string; name: string; description: string; limits: { daily?: number; monthly?: number; note: string } }
interface ProviderRow { id: string; domainId: string; provider: string; status: string; lastError: string | null; sentToday: number; sentMonth: number }
interface DomainLite { id: string; domain: string; sendingProviderId: string | null }

export default function AdminProvidersPage() {
  const [catalogue, setCatalogue] = useState<CatalogueItem[]>([]);
  const [providers, setProviders] = useState<ProviderRow[]>([]);
  const [domains, setDomains] = useState<DomainLite[]>([]);
  const [form, setForm] = useState<{ domainId: string; provider: string; config: Record<string, string> }>({
    domainId: "", provider: "resend", config: { region: "us-east-1" },
  });
  const [dnsRecords, setDnsRecords] = useState<{ type: string; name: string; value: string; note?: string }[] | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const data = await (await fetch("/api/admin/providers")).json() as { catalogue: CatalogueItem[]; providers: ProviderRow[] };
    setCatalogue(data.catalogue ?? []);
    setProviders(data.providers ?? []);
    const d = await (await fetch("/api/admin/domains")).json() as { domains: DomainLite[] };
    setDomains(d.domains ?? []);
    setForm((f) => ({ ...f, domainId: f.domainId || d.domains?.[0]?.id || "" }));
  }, []);
  useEffect(() => { void load(); }, [load]);

  const domainName = (id: string) => domains.find((d) => d.id === id)?.domain ?? id;

  async function addProvider() {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/providers", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domainId: form.domainId, provider: form.provider, config: form.config }),
      });
      const data = (await res.json()) as { error?: string; dnsRecords?: typeof dnsRecords };
      if (!res.ok) throw new Error(data.error ?? "Failed");
      setDnsRecords(data.dnsRecords ?? null);
      toast.success("Provider saved and set as the domain default");
      void load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  async function testProvider(row: ProviderRow) {
    const recipient = window.prompt("Send a test email to:");
    if (!recipient) return;
    const res = await fetch("/api/admin/providers", {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: row.id, action: "test", testRecipient: recipient }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) toast.error(data.error ?? "Test failed");
    else toast.success("Test email sent");
    void load();
  }

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <h1 className="text-xl font-semibold tracking-tight">Providers & keys</h1>
      <p className="max-w-2xl text-sm text-muted-foreground">
        API keys are stored AES-GCM encrypted and never shown again. Webhook URLs for delivery events:
        <code className="mx-1 rounded bg-muted px-1.5 py-0.5 text-xs">/api/webhooks/resend</code>
        <code className="rounded bg-muted px-1.5 py-0.5 text-xs">/api/webhooks/ses</code>
      </p>

      <div className="grid gap-4 lg:grid-cols-3">
        {catalogue.map((c) => (
          <Card key={c.id}>
            <CardHeader className="pb-2"><CardTitle className="text-base">{c.name}</CardTitle><CardDescription>{c.description}</CardDescription></CardHeader>
            <CardContent className="text-xs text-muted-foreground">{c.limits.note}</CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">Configured providers</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {providers.length === 0 && <p className="text-sm text-muted-foreground">None yet. Add one below.</p>}
          {providers.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2.5 text-sm">
              <span className="font-medium capitalize">{p.provider}</span>
              <span className="text-muted-foreground">{domainName(p.domainId)}</span>
              {domains.find((d) => d.id === p.domainId)?.sendingProviderId === p.id && <Badge variant="secondary">Default</Badge>}
              <Badge variant={p.status === "verified" ? "secondary" : p.status === "failing" ? "destructive" : "outline"} className="capitalize">{p.status}</Badge>
              <span className="text-xs text-muted-foreground">{p.sentToday} today · {p.sentMonth} this month</span>
              {p.lastError && <span className="w-full text-xs text-destructive">{p.lastError}</span>}
              <span className="ml-auto flex gap-1">
                <Button size="sm" variant="outline" onClick={() => testProvider(p)}><Send className="mr-1.5 h-3.5 w-3.5" /> Test</Button>
                <Button size="sm" variant="ghost" className="text-destructive" onClick={async () => {
                  await fetch(`/api/admin/providers?id=${p.id}`, { method: "DELETE" });
                  void load();
                }}><Trash2 className="h-3.5 w-3.5" /></Button>
              </span>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Add provider</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Domain</Label>
              <Select value={form.domainId} onValueChange={(v) => setForm({ ...form, domainId: v ?? "" })}>
                <SelectTrigger><SelectValue placeholder="Choose domain">{domains.find((d) => d.id === form.domainId)?.domain ?? ""}</SelectValue></SelectTrigger>
                <SelectContent>{domains.map((d) => <SelectItem key={d.id} value={d.id}>{d.domain}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Provider</Label>
              <Select value={form.provider} onValueChange={(v) => setForm({ ...form, provider: v ?? "resend" })}>
                <SelectTrigger><SelectValue>{catalogue.find((c) => c.id === form.provider)?.name ?? ""}</SelectValue></SelectTrigger>
                <SelectContent>{catalogue.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
          {form.provider === "resend" && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2"><Label>API key</Label><Input type="password" value={form.config.apiKey ?? ""} onChange={(e) => setForm({ ...form, config: { ...form.config, apiKey: e.target.value } })} placeholder="re_…" /></div>
              <div className="space-y-2"><Label>Webhook signing secret (optional, for delivery events)</Label><Input type="password" value={form.config.webhookSecret ?? ""} onChange={(e) => setForm({ ...form, config: { ...form.config, webhookSecret: e.target.value } })} placeholder="whsec_…" /></div>
            </div>
          )}
          {form.provider === "ses" && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2"><Label>Access key ID</Label><Input value={form.config.accessKeyId ?? ""} onChange={(e) => setForm({ ...form, config: { ...form.config, accessKeyId: e.target.value } })} /></div>
              <div className="space-y-2"><Label>Secret access key</Label><Input type="password" value={form.config.secretAccessKey ?? ""} onChange={(e) => setForm({ ...form, config: { ...form.config, secretAccessKey: e.target.value } })} /></div>
              <div className="space-y-2"><Label>Region</Label><Input value={form.config.region ?? "us-east-1"} onChange={(e) => setForm({ ...form, config: { ...form.config, region: e.target.value } })} /></div>
              <div className="space-y-2"><Label>MAIL FROM subdomain (optional)</Label><Input value={form.config.mailFromDomain ?? ""} onChange={(e) => setForm({ ...form, config: { ...form.config, mailFromDomain: e.target.value } })} /></div>
              <div className="space-y-2"><Label>Configuration set (optional, for SNS events)</Label><Input value={form.config.configurationSet ?? ""} onChange={(e) => setForm({ ...form, config: { ...form.config, configurationSet: e.target.value } })} /></div>
            </div>
          )}
          {form.provider === "cloudflare" && (
            <p className="rounded-lg bg-muted p-3 text-sm text-muted-foreground">No key. Uses the Worker&apos;s send_email binding (Workers Paid, beta). Uncomment the binding in wrangler.toml and redeploy.</p>
          )}
          <Button onClick={addProvider} disabled={busy || !form.domainId}>
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />} Save provider
          </Button>
          {dnsRecords && dnsRecords.length > 0 && (
            <div className="rounded-lg border p-3">
              <p className="mb-2 text-sm font-medium">DNS records for this provider (add in Cloudflare → DNS):</p>
              <ul className="space-y-1 font-mono text-xs">
                {dnsRecords.map((r, i) => <li key={i}>{r.type} {r.name} → {r.value}{r.note ? <span className="font-sans text-muted-foreground"> ({r.note})</span> : null}</li>)}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
