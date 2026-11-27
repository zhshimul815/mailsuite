"use client";

import { useCallback, useEffect, useState } from "react";
import { Bell, Copy, KeyRound, Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

interface MailboxInfo { id: string; address: string; signatureHtml: string | null }
interface Token { id: string; name: string; created_at: number; last_used_at: number | null }
interface Filter { id: string; name: string; match: Record<string, string>; actions: Record<string, string>; enabled: number }
interface Rule { id: string; kind: string; address: string }

export default function AppSettingsPage() {
  const [me, setMe] = useState<{ name: string | null; email: string; username: string | null } | null>(null);
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [mailboxes, setMailboxes] = useState<MailboxInfo[]>([]);
  const [sigMailbox, setSigMailbox] = useState<string>("");
  const [signature, setSignature] = useState("");
  const [tokens, setTokens] = useState<Token[]>([]);
  const [newTokenName, setNewTokenName] = useState("");
  const [rawToken, setRawToken] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filter[]>([]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [filterForm, setFilterForm] = useState({ name: "", fromContains: "", subjectContains: "", moveTo: "archive" });
  const [ruleForm, setRuleForm] = useState({ kind: "block", address: "" });
  const [labels, setLabels] = useState<{ id: string; name: string; colour: string }[]>([]);
  const [labelName, setLabelName] = useState("");
  const [busy, setBusy] = useState(false);

  const activeMailbox = mailboxes[0]?.id ?? "";

  const load = useCallback(async () => {
    const meRes = await (await fetch("/api/auth/me")).json() as { user: typeof me };
    setMe(meRes.user);
    setName(meRes.user?.name ?? "");
    setUsername(meRes.user?.username ?? "");
    const mb = await (await fetch("/api/mailboxes")).json() as { mailboxes: MailboxInfo[] };
    setMailboxes(mb.mailboxes ?? []);
    if (mb.mailboxes?.[0]) {
      setSigMailbox(mb.mailboxes[0].id);
      setSignature(mb.mailboxes[0].signatureHtml ?? "");
      const f = await (await fetch(`/api/filters?mailboxId=${mb.mailboxes[0].id}`)).json() as { filters: Filter[]; rules: Rule[] };
      setFilters(f.filters ?? []);
      setRules(f.rules ?? []);
      const l = await (await fetch(`/api/labels?mailboxId=${mb.mailboxes[0].id}`)).json() as { labels: typeof labels };
      setLabels(l.labels ?? []);
    }
    const t = await (await fetch("/api/tokens")).json() as { tokens: Token[] };
    setTokens(t.tokens ?? []);
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function saveProfile() {
    setBusy(true);
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, username: username || null }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Failed");
      toast.success("Profile saved");
      void load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  async function enablePush() {
    try {
      const reg = await navigator.serviceWorker.ready;
      const keyRes = await (await fetch("/api/push")).json() as { publicKey: string | null };
      if (!keyRes.publicKey) { toast.error("Web push is not enabled on this instance"); return; }
      const key = Uint8Array.from(atob(keyRes.publicKey.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key as BufferSource });
      const json = sub.toJSON();
      await fetch("/api/push", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
      });
      toast.success("New-mail notifications on for this device");
    } catch {
      toast.error("Could not enable notifications — check the browser permission");
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4 sm:p-6">
      <h1 className="text-xl font-semibold tracking-tight">Settings</h1>

      <Card>
        <CardHeader><CardTitle className="text-base">Profile</CardTitle><CardDescription>Your username is your booking page address: /book/username.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2"><Label>Display name</Label><Input value={name} onChange={(e) => setName(e.target.value)} /></div>
            <div className="space-y-2"><Label>Username (booking link)</Label><Input value={username} onChange={(e) => setUsername(e.target.value.toLowerCase())} placeholder="your-name" /></div>
          </div>
          <p className="text-sm text-muted-foreground">Signed in as {me?.email}</p>
          <Button onClick={saveProfile} disabled={busy}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Save profile</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Email signature</CardTitle><CardDescription>Per mailbox. HTML allowed; it is sanitised on save by the admin default rules.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <Select value={sigMailbox} onValueChange={(v) => {
            setSigMailbox(v ?? "");
            setSignature(mailboxes.find((m) => m.id === v)?.signatureHtml ?? "");
          }}>
            <SelectTrigger className="max-w-sm"><SelectValue>{mailboxes.find((m) => m.id === sigMailbox)?.address ?? ""}</SelectValue></SelectTrigger>
            <SelectContent>{mailboxes.map((m) => <SelectItem key={m.id} value={m.id}>{m.address}</SelectItem>)}</SelectContent>
          </Select>
          <Textarea value={signature} onChange={(e) => setSignature(e.target.value)} rows={4} placeholder={"<p>— Your Name<br>Role, Company</p>"} className="font-mono text-xs" />
          <Button variant="outline" onClick={async () => {
            const res = await fetch("/api/profile", {
              method: "PATCH", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ mailboxId: sigMailbox, signatureHtml: signature }),
            });
            if (res.ok) toast.success("Signature saved");
            else toast.error("Could not save signature");
          }}>Save signature</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Labels</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {labels.map((l) => (
              <span key={l.id} className="flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs" style={{ borderColor: l.colour }}>
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: l.colour }} /> {l.name}
                <button aria-label={`Delete ${l.name}`} onClick={async () => {
                  await fetch(`/api/labels?id=${l.id}`, { method: "DELETE" });
                  void load();
                }}><Trash2 className="h-3 w-3" /></button>
              </span>
            ))}
          </div>
          <div className="flex gap-2">
            <Input value={labelName} onChange={(e) => setLabelName(e.target.value)} placeholder="New label name" className="max-w-xs" />
            <Button variant="outline" disabled={!labelName || !activeMailbox} onClick={async () => {
              await fetch("/api/labels", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ mailboxId: activeMailbox, name: labelName, colour: "#0f766e" }),
              });
              setLabelName("");
              void load();
            }}><Plus className="mr-1.5 h-3.5 w-3.5" /> Add label</Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Filters & blocked senders</CardTitle><CardDescription>Filters run on new mail in order. Blocked senders go to spam.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <ul className="space-y-2">
            {filters.map((f) => (
              <li key={f.id} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
                <span className="font-medium">{f.name}</span>
                <span className="text-muted-foreground">
                  {f.match.fromContains ? `from contains "${f.match.fromContains}" ` : ""}{f.match.subjectContains ? `subject contains "${f.match.subjectContains}"` : ""} → {f.actions.moveTo ?? f.actions.labelId ?? "action"}
                </span>
                <Button size="icon" variant="ghost" className="ml-auto h-7 w-7" onClick={async () => {
                  await fetch(`/api/filters?type=filter&id=${f.id}`, { method: "DELETE" });
                  void load();
                }}><Trash2 className="h-3.5 w-3.5" /></Button>
              </li>
            ))}
            {rules.map((r) => (
              <li key={r.id} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
                <span className="font-medium capitalize">{r.kind}</span><span>{r.address}</span>
                <Button size="icon" variant="ghost" className="ml-auto h-7 w-7" onClick={async () => {
                  await fetch(`/api/filters?type=rule&id=${r.id}`, { method: "DELETE" });
                  void load();
                }}><Trash2 className="h-3.5 w-3.5" /></Button>
              </li>
            ))}
          </ul>
          <div className="grid gap-2 sm:grid-cols-4">
            <Input placeholder="Filter name" value={filterForm.name} onChange={(e) => setFilterForm({ ...filterForm, name: e.target.value })} />
            <Input placeholder="From contains" value={filterForm.fromContains} onChange={(e) => setFilterForm({ ...filterForm, fromContains: e.target.value })} />
            <Input placeholder="Subject contains" value={filterForm.subjectContains} onChange={(e) => setFilterForm({ ...filterForm, subjectContains: e.target.value })} />
            <Select value={filterForm.moveTo} onValueChange={(v) => setFilterForm({ ...filterForm, moveTo: v ?? "archive" })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="archive">Move to archive</SelectItem>
                <SelectItem value="spam">Move to spam</SelectItem>
                <SelectItem value="trash">Move to trash</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={!activeMailbox || !filterForm.name} onClick={async () => {
              await fetch("/api/filters", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  mailboxId: activeMailbox, type: "filter", name: filterForm.name,
                  match: { fromContains: filterForm.fromContains || undefined, subjectContains: filterForm.subjectContains || undefined },
                  actions: { moveTo: filterForm.moveTo },
                }),
              });
              setFilterForm({ name: "", fromContains: "", subjectContains: "", moveTo: "archive" });
              void load();
            }}><Plus className="mr-1.5 h-3.5 w-3.5" /> Add filter</Button>
            <span className="mx-1 hidden border-l sm:block" />
            <Select value={ruleForm.kind} onValueChange={(v) => setRuleForm({ ...ruleForm, kind: v ?? "block" })}>
              <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="block">Block</SelectItem><SelectItem value="allow">Allow</SelectItem></SelectContent>
            </Select>
            <Input placeholder="sender@example.com or @domain.com" value={ruleForm.address} onChange={(e) => setRuleForm({ ...ruleForm, address: e.target.value })} className="max-w-64" />
            <Button variant="outline" disabled={!activeMailbox || !ruleForm.address} onClick={async () => {
              await fetch("/api/filters", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ mailboxId: activeMailbox, type: "rule", kind: ruleForm.kind, address: ruleForm.address }),
              });
              setRuleForm({ kind: "block", address: "" });
              void load();
            }}>Add rule</Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Notifications</CardTitle><CardDescription>Web push for new mail on this device (PWA).</CardDescription></CardHeader>
        <CardContent>
          <Button variant="outline" onClick={enablePush}><Bell className="mr-2 h-4 w-4" /> Enable notifications on this device</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">API tokens</CardTitle><CardDescription>Personal tokens for the REST API (Authorization: Bearer mst_…). Shown once at creation.</CardDescription></CardHeader>
        <CardContent className="space-y-3">
          {tokens.map((t) => (
            <div key={t.id} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
              <KeyRound className="h-4 w-4 text-muted-foreground" />
              <span className="font-medium">{t.name}</span>
              <span className="text-xs text-muted-foreground">created {new Date(t.created_at).toLocaleDateString()}{t.last_used_at ? ` · last used ${new Date(t.last_used_at).toLocaleDateString()}` : ""}</span>
              <Button size="icon" variant="ghost" className="ml-auto h-7 w-7" onClick={async () => {
                await fetch(`/api/tokens?id=${t.id}`, { method: "DELETE" });
                void load();
              }}><Trash2 className="h-3.5 w-3.5" /></Button>
            </div>
          ))}
          {rawToken && (
            <div className="flex items-center gap-2 rounded-lg bg-amber-500/10 px-3 py-2 text-sm">
              <code className="min-w-0 flex-1 truncate">{rawToken}</code>
              <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard.writeText(rawToken); toast.success("Token copied"); }}>
                <Copy className="mr-1.5 h-3.5 w-3.5" /> Copy
              </Button>
            </div>
          )}
          <div className="flex gap-2">
            <Input value={newTokenName} onChange={(e) => setNewTokenName(e.target.value)} placeholder="Token name (e.g. CLI)" className="max-w-xs" />
            <Button variant="outline" disabled={!newTokenName} onClick={async () => {
              const res = await (await fetch("/api/tokens", {
                method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: newTokenName }),
              })).json() as { token: string };
              setRawToken(res.token);
              setNewTokenName("");
              void load();
            }}><Plus className="mr-1.5 h-3.5 w-3.5" /> Create token</Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
