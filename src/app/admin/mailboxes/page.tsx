"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface Member { user_id: string; access: string }
interface MailboxRow {
  id: string; address: string; domain: string; domainId: string; displayName: string | null;
  kind: string; status: string; quotaMb: number; members: Member[]; aliases: { alias: string }[];
  counters: Record<string, number>;
}
interface UserLite { id: string; email: string; name: string | null }
interface DomainLite { id: string; domain: string }

export default function AdminMailboxesPage() {
  const [mailboxes, setMailboxes] = useState<MailboxRow[]>([]);
  const [users, setUsers] = useState<UserLite[]>([]);
  const [domains, setDomains] = useState<DomainLite[]>([]);
  const [form, setForm] = useState({ domainId: "", localPart: "", displayName: "", kind: "personal", quotaMb: 1024 });
  const [aliasInputs, setAliasInputs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const data = await (await fetch("/api/admin/mailboxes")).json() as { mailboxes: MailboxRow[]; users: UserLite[]; domains: DomainLite[] };
    setMailboxes(data.mailboxes ?? []);
    setUsers(data.users ?? []);
    setDomains(data.domains ?? []);
    setForm((f) => ({ ...f, domainId: f.domainId || data.domains?.[0]?.id || "" }));
  }, []);
  useEffect(() => { void load(); }, [load]);

  const userName = (id: string) => users.find((u) => u.id === id)?.name ?? users.find((u) => u.id === id)?.email ?? id;

  async function patch(id: string, body: Record<string, unknown>) {
    const res = await fetch("/api/admin/mailboxes", {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, ...body }),
    });
    if (!res.ok) {
      const data = (await res.json()) as { error?: string };
      toast.error(data.error ?? "Failed");
    }
    void load();
  }

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <h1 className="text-xl font-semibold tracking-tight">Mailboxes</h1>

      <Card>
        <CardHeader><CardTitle className="text-base">Create mailbox</CardTitle><CardDescription>Creates the mailbox and its Email Routing address rule. Aliases and plus addressing (+tag) work on every mailbox.</CardDescription></CardHeader>
        <CardContent>
          <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5" onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              const res = await fetch("/api/admin/mailboxes", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ ...form, quotaMb: Number(form.quotaMb) }),
              });
              const data = (await res.json()) as { error?: string };
              if (!res.ok) throw new Error(data.error ?? "Failed");
              toast.success("Mailbox created");
              setForm((f) => ({ ...f, localPart: "", displayName: "" }));
              void load();
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Failed");
            } finally {
              setBusy(false);
            }
          }}>
            <div className="space-y-2">
              <Label>Domain</Label>
              <Select value={form.domainId} onValueChange={(v) => setForm({ ...form, domainId: v ?? "" })}>
                <SelectTrigger><SelectValue placeholder="Domain">{domains.find((d) => d.id === form.domainId)?.domain ?? ""}</SelectValue></SelectTrigger>
                <SelectContent>{domains.map((d) => <SelectItem key={d.id} value={d.id}>{d.domain}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-2"><Label>Name (before @)</Label><Input value={form.localPart} onChange={(e) => setForm({ ...form, localPart: e.target.value })} placeholder="support" required /></div>
            <div className="space-y-2"><Label>Display name</Label><Input value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} placeholder="Support team" /></div>
            <div className="space-y-2">
              <Label>Kind</Label>
              <Select value={form.kind} onValueChange={(v) => setForm({ ...form, kind: v ?? "personal" })}>
                <SelectTrigger><SelectValue>{form.kind === "shared" ? "Shared inbox" : "Personal"}</SelectValue></SelectTrigger>
                <SelectContent><SelectItem value="personal">Personal</SelectItem><SelectItem value="shared">Shared inbox</SelectItem></SelectContent>
              </Select>
            </div>
            <div className="space-y-2"><Label>Quota (MB, soft)</Label><Input type="number" min={0} value={form.quotaMb} onChange={(e) => setForm({ ...form, quotaMb: Number(e.target.value) })} /></div>
            <div className="lg:col-span-5"><Button type="submit" disabled={busy}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />} Create mailbox</Button></div>
          </form>
        </CardContent>
      </Card>

      {mailboxes.map((m) => (
        <Card key={m.id}>
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="text-base">{m.address}</CardTitle>
              <Badge variant={m.kind === "shared" ? "secondary" : "outline"}>{m.kind === "shared" ? "Shared inbox" : "Personal"}</Badge>
              <Badge variant={m.status === "active" ? "secondary" : "destructive"} className="capitalize">{m.status}</Badge>
              <span className="text-xs text-muted-foreground">
                {m.counters?.inboxTotal ?? 0} inbox · {m.counters?.inboxUnread ?? 0} unread · quota {m.quotaMb} MB (soft)
              </span>
              <span className="ml-auto flex gap-1">
                <Button size="sm" variant="ghost" onClick={() => patch(m.id, { status: m.status === "active" ? "disabled" : "active" })}>
                  {m.status === "active" ? "Disable" : "Enable"}
                </Button>
                <Button size="sm" variant="ghost" className="text-destructive" onClick={async () => {
                  if (!window.confirm(`Disable ${m.address} and remove its members? Messages are kept.`)) return;
                  await fetch(`/api/admin/mailboxes?id=${m.id}`, { method: "DELETE" });
                  void load();
                }}><Trash2 className="h-3.5 w-3.5" /></Button>
              </span>
            </div>
          </CardHeader>
          <CardContent className="grid gap-4 lg:grid-cols-2">
            <div>
              <p className="mb-2 text-sm font-medium">Access</p>
              <div className="space-y-1.5">
                {users.map((u) => {
                  const member = m.members.find((x) => x.user_id === u.id);
                  return (
                    <label key={u.id} className="flex items-center gap-2.5 rounded-lg border px-3 py-2 text-sm transition-colors duration-[140ms] hover:bg-accent/50">
                      <Checkbox checked={Boolean(member)} onCheckedChange={(on) => {
                        void patch(m.id, { member: { userId: u.id, access: on ? "member" : null } });
                      }} />
                      <span className="min-w-0 flex-1 truncate">{u.name ?? u.email} <span className="text-muted-foreground">{u.email}</span></span>
                      {member && (
                        <Select value={member.access} onValueChange={(access) => void patch(m.id, { member: { userId: u.id, access } })}>
                          <SelectTrigger className="h-7 w-24"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="owner">Owner</SelectItem>
                            <SelectItem value="member">Member</SelectItem>
                            <SelectItem value="readonly">Read-only</SelectItem>
                          </SelectContent>
                        </Select>
                      )}
                    </label>
                  );
                })}
              </div>
              {m.members.length > 0 && (
                <p className="mt-2 text-xs text-muted-foreground">Members: {m.members.map((x) => `${userName(x.user_id)} (${x.access})`).join(", ")}</p>
              )}
            </div>
            <div>
              <p className="mb-2 text-sm font-medium">Aliases</p>
              <div className="flex flex-wrap gap-1.5">
                {m.aliases.map((a) => (
                  <span key={a.alias} className="flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs">
                    {a.alias}
                    <button aria-label={`Remove ${a.alias}`} onClick={() => void patch(m.id, { alias: { alias: a.alias, remove: true } })}><Trash2 className="h-3 w-3" /></button>
                  </span>
                ))}
                {m.aliases.length === 0 && <span className="text-xs text-muted-foreground">No aliases. Plus addressing (name+tag@{m.domain}) works without setup.</span>}
              </div>
              <div className="mt-2 flex gap-2">
                <Input placeholder={`alias@${m.domain}`} value={aliasInputs[m.id] ?? ""} onChange={(e) => setAliasInputs((s) => ({ ...s, [m.id]: e.target.value }))} className="max-w-xs" />
                <Button size="sm" variant="outline" disabled={!aliasInputs[m.id]} onClick={() => {
                  void patch(m.id, { alias: { alias: aliasInputs[m.id] } });
                  setAliasInputs((s) => ({ ...s, [m.id]: "" }));
                }}><Plus className="mr-1 h-3.5 w-3.5" /> Add alias</Button>
              </div>
            </div>
          </CardContent>
        </Card>
      ))}
      {mailboxes.length === 0 && <p className="text-sm text-muted-foreground">No mailboxes yet.</p>}
    </div>
  );
}
