"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, MailPlus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface UserRow { id: string; email: string; name: string | null; role: string; status: string; username: string | null; createdAt: number }
interface InviteRow { id: string; email: string; role: string; expires_at: number }

export default function AdminTeamPage() {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [form, setForm] = useState({ email: "", role: "staff" });
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const data = await (await fetch("/api/admin/users")).json() as { users: UserRow[]; invites: InviteRow[] };
    setUsers(data.users ?? []);
    setInvites(data.invites ?? []);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/admin/users", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form),
      });
      const data = (await res.json()) as { error?: string; emailed?: boolean; link?: string };
      if (!res.ok) throw new Error(data.error ?? "Failed");
      if (data.emailed) toast.success("Invite emailed");
      else { setInviteLink(data.link ?? null); toast.success("Invite created — email could not be sent, share the link manually"); }
      setForm({ email: "", role: "staff" });
      void load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <h1 className="text-xl font-semibold tracking-tight">Team & staff</h1>

      <Card>
        <CardHeader><CardTitle className="text-base">Members</CardTitle><CardDescription>Roles: owner (everything), admin (manage team, domains, mailboxes), staff (mailboxes they are assigned to).</CardDescription></CardHeader>
        <CardContent className="space-y-2">
          {users.map((u) => (
            <div key={u.id} className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2.5 text-sm">
              <span className="font-medium">{u.name ?? u.email}</span>
              <span className="text-muted-foreground">{u.email}</span>
              {u.username && <span className="text-xs text-muted-foreground">/book/{u.username}</span>}
              <Badge variant={u.status === "active" ? "secondary" : "outline"} className="capitalize">{u.status}</Badge>
              <span className="ml-auto flex items-center gap-2">
                <Select value={u.role} disabled={u.role === "owner"} onValueChange={async (role) => {
                  await fetch("/api/admin/users", {
                    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: u.id, role }),
                  });
                  toast.success("Role updated");
                  void load();
                }}>
                  <SelectTrigger className="h-8 w-28"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="owner">Owner</SelectItem>
                    <SelectItem value="admin">Admin</SelectItem>
                    <SelectItem value="staff">Staff</SelectItem>
                  </SelectContent>
                </Select>
                {u.role !== "owner" && (
                  <Button size="sm" variant="ghost" className="text-destructive" onClick={async () => {
                    if (!window.confirm(`Disable ${u.email}? They keep their mailboxes but cannot sign in.`)) return;
                    await fetch(`/api/admin/users?id=${u.id}`, { method: "DELETE" });
                    void load();
                  }}><Trash2 className="h-3.5 w-3.5" /></Button>
                )}
              </span>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Invite by email</CardTitle><CardDescription>The invite link is valid for 7 days. It is emailed through this instance&apos;s sending provider when one is configured.</CardDescription></CardHeader>
        <CardContent>
          <form onSubmit={invite} className="flex flex-wrap items-end gap-3">
            <div className="space-y-2">
              <Label>Email</Label>
              <Input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="teammate@example.com" className="w-64" />
            </div>
            <div className="space-y-2">
              <Label>Role</Label>
              <Select value={form.role} onValueChange={(v) => setForm({ ...form, role: v ?? "staff" })}>
                <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="staff">Staff</SelectItem><SelectItem value="admin">Admin</SelectItem></SelectContent>
              </Select>
            </div>
            <Button type="submit" disabled={busy}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <MailPlus className="mr-2 h-4 w-4" />} Send invite</Button>
          </form>
          {inviteLink && (
            <p className="mt-3 break-all rounded-lg bg-amber-500/10 px-3 py-2 text-sm">
              Invite link (share manually): <code>{inviteLink}</code>
            </p>
          )}
          {invites.length > 0 && (
            <div className="mt-4 space-y-1.5">
              <p className="text-sm font-medium">Pending invites</p>
              {invites.map((i) => (
                <p key={i.id} className="text-sm text-muted-foreground">{i.email} — {i.role}, expires {new Date(i.expires_at).toLocaleDateString()}</p>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
