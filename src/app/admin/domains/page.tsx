"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, CircleAlert, Loader2, Plus, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface DomainRow {
  id: string; domain: string; cfZoneId: string | null; routingEnabled: boolean;
  catchAllMailboxId: string | null; sendingProviderId: string | null; mailboxCount: number;
  dns: { id: string; type: string; name: string; content: string; purpose: string }[];
}

export default function AdminDomainsPage() {
  const [domains, setDomains] = useState<DomainRow[]>([]);
  const [newDomain, setNewDomain] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, { step: string; ok: boolean; detail: string }[]>>({});

  const load = useCallback(async () => {
    const data = await (await fetch("/api/admin/domains")).json() as { domains: DomainRow[] };
    setDomains(data.domains ?? []);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function applyRouting(domainId: string) {
    setBusy(domainId);
    try {
      const res = await fetch("/api/setup/routing", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domainId, confirmReplaceMx: true }),
      });
      const data = (await res.json()) as { results?: typeof results[string]; error?: string };
      if (data.results) setResults((r) => ({ ...r, [domainId]: data.results! }));
      if (!res.ok) throw new Error(data.error ?? "Failed");
      toast.success("Routing + DNS applied");
      void load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold tracking-tight">Domains & DNS</h1>
        <div className="ml-auto flex gap-2">
          <Input value={newDomain} onChange={(e) => setNewDomain(e.target.value)} placeholder="example.com" className="w-52" />
          <Button disabled={!newDomain} onClick={async () => {
            const res = await fetch("/api/admin/domains", {
              method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ domain: newDomain }),
            });
            const data = (await res.json()) as { error?: string };
            if (!res.ok) { toast.error(data.error ?? "Failed"); return; }
            setNewDomain("");
            toast.success("Domain added");
            void load();
          }}><Plus className="mr-1.5 h-4 w-4" /> Add domain</Button>
        </div>
      </div>

      {domains.map((d) => (
        <Card key={d.id}>
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="text-base">{d.domain}</CardTitle>
              <Badge variant={d.routingEnabled ? "secondary" : "outline"}>{d.routingEnabled ? "Routing on" : "Routing off"}</Badge>
              <Badge variant="outline">{d.mailboxCount} mailbox{d.mailboxCount === 1 ? "" : "es"}</Badge>
              {!d.cfZoneId && <Badge variant="destructive">Zone not found in Cloudflare account</Badge>}
              <div className="ml-auto flex gap-2">
                <Button size="sm" variant="outline" disabled={busy === d.id} onClick={() => applyRouting(d.id)}>
                  {busy === d.id ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1.5 h-3.5 w-3.5" />}
                  Apply routing + DNS
                </Button>
                <Button size="sm" variant="ghost" className="text-destructive" onClick={async () => {
                  if (!window.confirm(`Remove ${d.domain}? Its mailboxes must be deleted first.`)) return;
                  const res = await fetch(`/api/admin/domains?id=${d.id}`, { method: "DELETE" });
                  const data = (await res.json()) as { error?: string };
                  if (!res.ok) toast.error(data.error ?? "Failed");
                  void load();
                }}><Trash2 className="h-3.5 w-3.5" /></Button>
              </div>
            </div>
            <CardDescription>
              MX route1/2/3.mx.cloudflare.net · SPF include:_spf.mx.cloudflare.net · DMARC at _dmarc.{d.domain}. Records below are the ones MailSuite manages.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {results[d.id] && (
              <ul className="space-y-1 text-sm">
                {results[d.id].map((r, i) => (
                  <li key={i} className="flex gap-2 ms-fade-in">
                    {r.ok ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />}
                    <span><strong>{r.step}:</strong> <span className="text-muted-foreground">{r.detail}</span></span>
                  </li>
                ))}
              </ul>
            )}
            {d.dns.length > 0 ? (
              <div className="overflow-hidden rounded-lg border">
                <table className="w-full text-sm">
                  <thead><tr className="bg-muted/50 text-left"><th className="px-3 py-1.5 font-medium">Type</th><th className="px-3 py-1.5 font-medium">Name</th><th className="px-3 py-1.5 font-medium">Value</th><th className="px-3 py-1.5 font-medium">Purpose</th></tr></thead>
                  <tbody>
                    {d.dns.map((r) => (
                      <tr key={r.id} className="border-t">
                        <td className="px-3 py-1.5 font-mono text-xs">{r.type}</td>
                        <td className="px-3 py-1.5 font-mono text-xs">{r.name}</td>
                        <td className="px-3 py-1.5 font-mono text-xs">{r.content}</td>
                        <td className="px-3 py-1.5 capitalize text-muted-foreground">{r.purpose}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No managed DNS records yet — use “Apply routing + DNS”.</p>
            )}
            <div className="flex items-center gap-2">
              <Label className="text-xs text-muted-foreground">Catch-all mailbox</Label>
              <CatchAllSelect domain={d} onChange={() => void load()} />
            </div>
          </CardContent>
        </Card>
      ))}
      {domains.length === 0 && <p className="text-sm text-muted-foreground">No domains yet. Add one above — it must exist as a zone in the connected Cloudflare account.</p>}
    </div>
  );
}

function CatchAllSelect({ domain, onChange }: { domain: DomainRow; onChange: () => void }) {
  const [boxes, setBoxes] = useState<{ id: string; address: string }[]>([]);
  useEffect(() => {
    fetch("/api/admin/mailboxes").then((r) => r.json()).then((d: { mailboxes: { id: string; address: string; domainId: string }[] }) => {
      setBoxes((d.mailboxes ?? []).filter((b) => b.domainId === domain.id));
    }).catch(() => undefined);
  }, [domain.id]);
  return (
    <Select value={domain.catchAllMailboxId ?? "off"} onValueChange={async (v) => {
      await fetch("/api/admin/domains", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: domain.id, catchAllMailboxId: v === "off" ? null : v }),
      });
      toast.success("Catch-all updated — re-apply routing + DNS to update Cloudflare");
      onChange();
    }}>
      <SelectTrigger className="h-8 w-64"><SelectValue>{domain.catchAllMailboxId ? (boxes.find((b) => b.id === domain.catchAllMailboxId)?.address ?? "") : "Off (reject unknown addresses)"}</SelectValue></SelectTrigger>
      <SelectContent>
        <SelectItem value="off">Off (reject unknown addresses)</SelectItem>
        {boxes.map((b) => <SelectItem key={b.id} value={b.id}>{b.address}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}
