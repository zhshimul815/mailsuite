"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { AppSettings } from "@/lib/settings";

type SettingsShape = Omit<AppSettings, "vapid"> & { vapid: { publicKey: string } | null };

export default function AdminSettingsPage() {
  const [settings, setSettings] = useState<SettingsShape | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const data = await (await fetch("/api/admin/settings")).json() as { settings: SettingsShape };
    setSettings(data.settings);
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (!settings) return <div className="flex h-64 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  const s = settings;
  const set = (patch: Partial<SettingsShape>) => setSettings({ ...s, ...patch });
  const setBranding = (patch: Partial<SettingsShape["branding"]>) => setSettings({ ...s, branding: { ...s.branding, ...patch } });
  const setFeatures = (patch: Partial<SettingsShape["features"]>) => setSettings({ ...s, features: { ...s.features, ...patch } });
  const setBookingPage = (patch: Partial<SettingsShape["bookingPage"]>) => setSettings({ ...s, bookingPage: { ...s.bookingPage, ...patch } });

  async function save() {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/settings", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ settings: s }),
      });
      if (!res.ok) throw new Error("Save failed");
      toast.success("Settings saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4 sm:p-6">
      <h1 className="text-xl font-semibold tracking-tight">Settings & branding</h1>

      <Card>
        <CardHeader><CardTitle className="text-base">Branding</CardTitle><CardDescription>Used on the landing page, booking pages, emails and the PWA manifest.</CardDescription></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2"><Label>App name</Label><Input value={s.branding.appName} onChange={(e) => setBranding({ appName: e.target.value })} /></div>
          <div className="space-y-2">
            <Label>Default theme</Label>
            <Select value={s.branding.defaultTheme} onValueChange={(v) => setBranding({ defaultTheme: (v as "light" | "dark" | "system") ?? "system" })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="system">System</SelectItem>
                <SelectItem value="light">Light</SelectItem>
                <SelectItem value="dark">Dark</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2"><Label>Logo URL (SVG/PNG, optional)</Label><Input value={s.branding.logoUrl ?? ""} onChange={(e) => setBranding({ logoUrl: e.target.value || null })} placeholder="https://…/logo.svg" /></div>
          <div className="space-y-2">
            <Label>Accent colour</Label>
            <div className="flex items-center gap-2">
              <input type="color" value={s.branding.accentColor} onChange={(e) => setBranding({ accentColor: e.target.value })} className="h-9 w-12 cursor-pointer rounded-md border bg-transparent" />
              <Input value={s.branding.accentColor} onChange={(e) => setBranding({ accentColor: e.target.value })} className="w-28" />
            </div>
          </div>
          <div className="space-y-2 sm:col-span-2"><Label>Welcome text (landing + booking pages)</Label><Input value={s.bookingPage.welcomeText} onChange={(e) => setBookingPage({ welcomeText: e.target.value })} placeholder="Business email and booking on your domain." /></div>
          <div className="space-y-2 sm:col-span-2"><Label>Booking page header text</Label><Input value={s.bookingPage.headerText} onChange={(e) => setBookingPage({ headerText: e.target.value })} placeholder="Pick a time that works for you." /></div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Email</CardTitle><CardDescription>The default signature is enforced: appended to every outbound email at send time; staff cannot remove it. A mailbox&apos;s own signature replaces it.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label>Default signature / footer (HTML)</Label>
            <Textarea value={s.defaultSignatureHtml} onChange={(e) => set({ defaultSignatureHtml: e.target.value })} rows={4} className="font-mono text-xs" placeholder="<p>— Team Example<br>example.com</p>" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Undo-send window (seconds)</Label>
              <Input type="number" min={0} max={30} value={s.undoSendSeconds} onChange={(e) => set({ undoSendSeconds: Number(e.target.value) })} className="w-28" />
            </div>
            <div className="space-y-2">
              <Label>Remote images in received mail</Label>
              <Select value={s.remoteImagesDefault} onValueChange={(v) => set({ remoteImagesDefault: (v as "block" | "allow") ?? "block" })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="block">Block by default (privacy)</SelectItem>
                  <SelectItem value="allow">Allow</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Retention & quotas</CardTitle><CardDescription>Nightly purge runs on the 03:00 UTC cron.</CardDescription></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-2"><Label>Trash purge (days)</Label><Input type="number" min={1} value={s.trashPurgeDays} onChange={(e) => set({ trashPurgeDays: Number(e.target.value) })} /></div>
          <div className="space-y-2"><Label>Spam purge (days)</Label><Input type="number" min={1} value={s.spamPurgeDays} onChange={(e) => set({ spamPurgeDays: Number(e.target.value) })} /></div>
          <div className="space-y-2"><Label>Abandoned drafts (days)</Label><Input type="number" min={1} value={s.draftCleanupDays} onChange={(e) => set({ draftCleanupDays: Number(e.target.value) })} /></div>
          <div className="space-y-2"><Label>Default mailbox quota (MB)</Label><Input type="number" min={0} value={Math.round(s.defaultQuotaBytes / 1048576)} onChange={(e) => set({ defaultQuotaBytes: Number(e.target.value) * 1048576 })} /></div>
          <div className="space-y-2"><Label>Default timezone</Label><Input value={s.locale.timezone} onChange={(e) => set({ locale: { ...s.locale, timezone: e.target.value } })} placeholder="UTC" /></div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Features</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {([
            ["booking", "Booking module", "Public booking pages and the calendar."],
            ["sharedMailboxes", "Shared mailboxes", "Team inboxes with multiple members."],
            ["staffCreateMailboxes", "Staff can create mailboxes", "When off, only owner/admin create mailboxes."],
            ["webPush", "Web push notifications", "New-mail push to installed PWAs."],
            ["customCss", "Custom CSS", "Apply the custom CSS below on the landing + booking pages."],
          ] as const).map(([key, label, desc]) => (
            <label key={key} className="flex items-center justify-between gap-4 rounded-lg border p-3">
              <span className="text-sm"><strong>{label}</strong><br /><span className="text-muted-foreground">{desc}</span></span>
              <Switch checked={s.features[key]} onCheckedChange={(v: boolean) => setFeatures({ [key]: v })} />
            </label>
          ))}
          {s.features.customCss && (
            <div className="space-y-2 ms-fade-in">
              <Label>Custom CSS (sanitised on save)</Label>
              <Textarea value={s.customCss} onChange={(e) => set({ customCss: e.target.value })} rows={6} className="font-mono text-xs" placeholder={"/* Applied on landing + booking pages */"} />
            </div>
          )}
        </CardContent>
      </Card>

      <Button onClick={save} disabled={busy} className="ms-press">
        {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />} Save settings
      </Button>
    </div>
  );
}
