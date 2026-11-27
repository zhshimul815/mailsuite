"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarCheck2, Copy, ExternalLink, Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

interface EventType {
  id: string; title: string; slug: string; durationMin: number; bufferBefore: number; bufferAfter: number;
  minNoticeH: number; maxPerDay: number | null; locationType: string; locationValue: string | null;
  description: string | null; isPublic: boolean; colour: string;
}
interface Booking {
  id: string; visitorName: string; visitorEmail: string; startAt: number; endAt: number;
  status: string; visitorTz: string; eventTitle?: string;
}
interface Rule { weekday: number; startMin: number; endMin: number }

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const fmtMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const parseMin = (v: string) => {
  const [h, m] = v.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

export default function BookingsPage() {
  const [eventTypes, setEventTypes] = useState<EventType[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [username, setUsername] = useState<string | null>(null);
  const [timezone, setTimezone] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [rules, setRules] = useState<Rule[]>([
    { weekday: 1, startMin: 540, endMin: 1020 }, { weekday: 2, startMin: 540, endMin: 1020 },
    { weekday: 3, startMin: 540, endMin: 1020 }, { weekday: 4, startMin: 540, endMin: 1020 },
    { weekday: 5, startMin: 540, endMin: 1020 },
  ]);
  const [overrides, setOverrides] = useState<{ date: string; kind: "off" | "custom"; startMin?: number; endMin?: number }[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ title: "", durationMin: 30, locationType: "video_link", locationValue: "", description: "" });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await (await fetch("/api/booking/event-types")).json() as {
        eventTypes: EventType[]; username: string | null;
        schedule: { timezone: string; rules: Rule[]; overrides: typeof overrides } | null;
      };
      setEventTypes(data.eventTypes ?? []);
      setUsername(data.username);
      if (data.schedule) {
        setTimezone(data.schedule.timezone);
        setRules(data.schedule.rules);
        setOverrides(data.schedule.overrides ?? []);
      }
      const b = await (await fetch("/api/booking/bookings")).json() as { bookings: Booking[] };
      setBookings(b.bookings ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const bookingBase = username ? `/book/${username}` : null;

  async function createEventType(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/booking/event-types", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, durationMin: Number(form.durationMin) }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Failed");
      toast.success("Event type created");
      setForm({ title: "", durationMin: 30, locationType: "video_link", locationValue: "", description: "" });
      void load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setSaving(false);
    }
  }

  async function saveSchedule() {
    setSaving(true);
    try {
      const res = await fetch("/api/booking/event-types", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ timezone, rules, overrides }),
      });
      if (!res.ok) throw new Error("Failed to save schedule");
      toast.success("Availability saved");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="flex h-64 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6">
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold tracking-tight">Bookings</h1>
        {bookingBase ? (
          <button className="flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-sm transition-transform duration-[140ms] hover:scale-[1.02] active:scale-[0.98]"
            onClick={() => { void navigator.clipboard.writeText(`${window.location.origin}${bookingBase}`); toast.success("Booking page link copied"); }}>
            <Copy className="h-3.5 w-3.5" /> {bookingBase}
          </button>
        ) : (
          <p className="text-sm text-amber-600">Set a username in Settings to get your public booking link.</p>
        )}
      </div>

      <Tabs defaultValue="events">
        <TabsList>
          <TabsTrigger value="events">Event types</TabsTrigger>
          <TabsTrigger value="availability">Availability</TabsTrigger>
          <TabsTrigger value="upcoming">Bookings ({bookings.filter((b) => b.status === "confirmed" && b.endAt >= Date.now()).length})</TabsTrigger>
        </TabsList>

        <TabsContent value="events" className="mt-4 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            {eventTypes.map((et, i) => (
              <Card key={et.id} className="ms-fade-in" style={{ animationDelay: `${i * 40}ms` }}>
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between gap-2">
                    <CardTitle className="flex items-center gap-2 text-base">
                      <span className="h-3 w-3 rounded-full" style={{ backgroundColor: et.colour }} />
                      {et.title}
                    </CardTitle>
                    <Badge variant={et.isPublic ? "secondary" : "outline"}>{et.isPublic ? "Public" : "Hidden"}</Badge>
                  </div>
                  <CardDescription>{et.durationMin} min · buffer {et.bufferBefore}+{et.bufferAfter} min · min notice {et.minNoticeH}h</CardDescription>
                </CardHeader>
                <CardContent className="flex flex-wrap items-center gap-2">
                  {bookingBase && (
                    <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard.writeText(`${window.location.origin}${bookingBase}/${et.slug}`); toast.success("Link copied"); }}>
                      <Copy className="mr-1.5 h-3.5 w-3.5" /> Copy link
                    </Button>
                  )}
                  {bookingBase && (
                    <a href={`${bookingBase}/${et.slug}`} target="_blank" rel="noreferrer"
                      className={buttonVariants({ size: "sm", variant: "ghost" })}>
                      <ExternalLink className="mr-1.5 h-3.5 w-3.5" /> Open
                    </a>
                  )}
                  <Button size="sm" variant="ghost" onClick={async () => {
                    await fetch("/api/booking/event-types", {
                      method: "PATCH", headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ id: et.id, isPublic: !et.isPublic }),
                    });
                    void load();
                  }}>{et.isPublic ? "Hide" : "Publish"}</Button>
                  <Button size="sm" variant="ghost" className="text-destructive" onClick={async () => {
                    if (!window.confirm(`Delete "${et.title}"? Existing bookings stay in the calendar.`)) return;
                    await fetch(`/api/booking/event-types?id=${et.id}`, { method: "DELETE" });
                    void load();
                  }}><Trash2 className="h-3.5 w-3.5" /></Button>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card>
            <CardHeader><CardTitle className="text-base">New event type</CardTitle></CardHeader>
            <CardContent>
              <form onSubmit={createEventType} className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2"><Label>Title</Label><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Intro call" required /></div>
                <div className="space-y-2"><Label>Duration (minutes)</Label><Input type="number" min={5} max={480} value={form.durationMin} onChange={(e) => setForm({ ...form, durationMin: Number(e.target.value) })} required /></div>
                <div className="space-y-2">
                  <Label>Location</Label>
                  <Select value={form.locationType} onValueChange={(v) => setForm({ ...form, locationType: v ?? "video_link" })}>
                    <SelectTrigger><SelectValue>{{ video_link: "Video call link", phone: "Phone call", in_person: "In person" }[form.locationType] ?? form.locationType}</SelectValue></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="video_link">Video call link</SelectItem>
                      <SelectItem value="phone">Phone call</SelectItem>
                      <SelectItem value="in_person">In person</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2"><Label>Location detail (link / number / address)</Label><Input value={form.locationValue} onChange={(e) => setForm({ ...form, locationValue: e.target.value })} placeholder="https://meet.example.com/…" /></div>
                <div className="space-y-2 sm:col-span-2"><Label>Description (shown on the booking page)</Label><Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="What this meeting is for" /></div>
                <div><Button type="submit" disabled={saving}>{saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />} Create event type</Button></div>
              </form>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="availability" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Weekly hours</CardTitle>
              <CardDescription>Times are in your timezone. Slots are generated from these rules; existing bookings and buffers block overlapping slots.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-2 max-w-xs">
                <Label>Timezone</Label>
                <Input value={timezone} onChange={(e) => setTimezone(e.target.value)} placeholder="Asia/Dhaka" />
              </div>
              {WEEKDAYS.map((day, weekday) => {
                const rule = rules.find((r) => r.weekday === weekday);
                return (
                  <div key={weekday} className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
                    <Switch checked={Boolean(rule)} onCheckedChange={(on: boolean) => {
                      setRules((prev) => on
                        ? [...prev, { weekday, startMin: 540, endMin: 1020 }]
                        : prev.filter((r) => r.weekday !== weekday));
                    }} />
                    <span className="w-24 text-sm font-medium">{day}</span>
                    {rule ? (
                      <span className="flex items-center gap-2">
                        <Input type="time" className="w-32" value={fmtMin(rule.startMin)} onChange={(e) => setRules((prev) => prev.map((r) => r.weekday === weekday ? { ...r, startMin: parseMin(e.target.value) } : r))} />
                        <span className="text-muted-foreground">→</span>
                        <Input type="time" className="w-32" value={fmtMin(rule.endMin)} onChange={(e) => setRules((prev) => prev.map((r) => r.weekday === weekday ? { ...r, endMin: parseMin(e.target.value) } : r))} />
                      </span>
                    ) : <span className="text-sm text-muted-foreground">Unavailable</span>}
                  </div>
                );
              })}
              <div className="space-y-2">
                <Label>Date overrides (days off)</Label>
                {overrides.map((o, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <Input type="date" className="w-44" value={o.date} onChange={(e) => setOverrides((prev) => prev.map((x, j) => j === i ? { ...x, date: e.target.value } : x))} />
                    <Badge variant="secondary">{o.kind === "off" ? "Day off" : "Custom hours"}</Badge>
                    <Button size="icon" variant="ghost" onClick={() => setOverrides((prev) => prev.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                ))}
                <Button size="sm" variant="outline" onClick={() => setOverrides((prev) => [...prev, { date: new Date().toISOString().slice(0, 10), kind: "off" }])}>
                  <Plus className="mr-1.5 h-3.5 w-3.5" /> Add day off
                </Button>
              </div>
              <Button onClick={saveSchedule} disabled={saving}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Save availability</Button>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="upcoming" className="mt-4">
          <Card>
            <CardContent className="p-0">
              {bookings.length === 0 ? (
                <div className="flex flex-col items-center gap-2 p-10 text-center">
                  <CalendarCheck2 className="h-8 w-8 text-muted-foreground/50" />
                  <p className="text-sm font-medium">No bookings yet</p>
                  <p className="text-xs text-muted-foreground">Share your booking page link and bookings will appear here and in the calendar.</p>
                </div>
              ) : (
                <ul className="divide-y">
                  {bookings.map((b) => (
                    <li key={b.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{b.eventTitle ?? "Booking"} — {b.visitorName}</p>
                        <p className="text-xs text-muted-foreground">
                          {new Date(b.startAt).toLocaleString()} · {b.visitorEmail} · {b.visitorTz}
                        </p>
                      </div>
                      <Badge variant={b.status === "confirmed" ? "secondary" : "outline"} className="capitalize">{b.status}</Badge>
                      {b.status === "confirmed" && (
                        <Button size="sm" variant="ghost" className="text-destructive" onClick={async () => {
                          await fetch("/api/booking/bookings", {
                            method: "PATCH", headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ id: b.id, action: "cancel" }),
                          });
                          toast.success("Booking cancelled — the visitor was emailed");
                          void load();
                        }}>Cancel</Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
