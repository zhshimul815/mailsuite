"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { CalendarPlus, Check, Download, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface Booking {
  id: string; visitorName: string; visitorEmail: string; startAt: number; endAt: number;
  status: string; visitorTz: string;
}
interface EventLite { title: string; slug: string; durationMin: number; locationType: string; locationValue: string | null }

function fmt(ms: number, tz: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit",
  }).format(new Date(ms));
}

export default function ManageBookingPage() {
  const params = useParams<{ token: string }>();
  const token = params.token;
  const [booking, setBooking] = useState<Booking | null>(null);
  const [event, setEvent] = useState<EventLite | null>(null);
  const [state, setState] = useState<"loading" | "invalid" | "ready">("loading");
  const [busy, setBusy] = useState(false);
  const [slots, setSlots] = useState<{ startAt: number; endAt: number }[] | null>(null);
  const [hostUsername, setHostUsername] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/public/booking/manage?token=${encodeURIComponent(token)}`);
    if (!res.ok) { setState("invalid"); return; }
    const data = (await res.json()) as { booking: Booking; event: EventLite; host: { username: string | null } | null };
    setBooking(data.booking);
    setEvent(data.event);
    setHostUsername(data.host?.username ?? null);
    setState("ready");
  }, [token]);

  useEffect(() => { void load(); }, [load]);

  async function act(body: Record<string, unknown>) {
    setBusy(true);
    try {
      const res = await fetch("/api/public/booking/manage", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, ...body }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Failed");
      toast.success(body.action === "cancel" ? "Booking cancelled" : "Booking rescheduled");
      setSlots(null);
      void load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  async function loadSlots() {
    if (!hostUsername || !event) { toast.error("Rescheduling is not available for this booking"); return; }
    const weekStart = Date.now() - 24 * 3600 * 1000;
    const res = await fetch(`/api/public/booking?username=${encodeURIComponent(hostUsername)}&slug=${encodeURIComponent(event.slug)}&week=${weekStart}`);
    if (!res.ok) { toast.error("Could not load available times"); return; }
    const data = (await res.json()) as { slots: { startAt: number; endAt: number }[] };
    setSlots((data.slots ?? []).slice(0, 24));
  }

  if (state === "loading") return <main className="flex min-h-screen items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></main>;
  if (state === "invalid" || !booking || !event) {
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-md flex-col items-center justify-center px-4 text-center">
        <X className="h-8 w-8 text-muted-foreground" />
        <h1 className="mt-3 text-xl font-semibold">Link not valid</h1>
        <p className="mt-1 text-sm text-muted-foreground">This booking link is invalid. Check the link in your confirmation email.</p>
      </main>
    );
  }

  const googleUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(event.title)}&dates=${new Date(booking.startAt).toISOString().replace(/[-:]/g, "").split(".")[0]}Z/${new Date(booking.endAt).toISOString().replace(/[-:]/g, "").split(".")[0]}Z`;

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md items-center px-4 py-10">
      <Card className="w-full ms-pop">
        <CardHeader className="text-center">
          {booking.status === "confirmed" ? (
            <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600"><Check className="h-6 w-6" /></span>
          ) : (
            <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-destructive/10 text-destructive"><X className="h-6 w-6" /></span>
          )}
          <CardTitle className="mt-2">{event.title}</CardTitle>
          <CardDescription>
            {booking.status === "confirmed" ? "Your booking is confirmed." : "This booking was cancelled."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-lg bg-muted/60 p-3 text-sm">
            <p><strong>When:</strong> {fmt(booking.startAt, booking.visitorTz)}</p>
            <p><strong>Duration:</strong> {event.durationMin} minutes</p>
            <p><strong>Where:</strong> {event.locationValue ?? event.locationType.replace("_", " ")}</p>
            <p><strong>Booked by:</strong> {booking.visitorName} ({booking.visitorEmail})</p>
          </div>
          {booking.status === "confirmed" && (
            <>
              <div className="flex gap-2">
                <a href={googleUrl} target="_blank" rel="noreferrer" className={`${buttonVariants({ variant: "outline" })} flex-1`}>
                  <CalendarPlus className="mr-1.5 h-4 w-4" /> Google Calendar
                </a>
                <Button variant="outline" className="flex-1" onClick={() => {
                  const ics = [
                    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//MailSuite//Booking//EN", "BEGIN:VEVENT",
                    `UID:${booking.id}@mailsuite`,
                    `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").split(".")[0]}Z`,
                    `DTSTART:${new Date(booking.startAt).toISOString().replace(/[-:]/g, "").split(".")[0]}Z`,
                    `DTEND:${new Date(booking.endAt).toISOString().replace(/[-:]/g, "").split(".")[0]}Z`,
                    `SUMMARY:${event.title}`, "END:VEVENT", "END:VCALENDAR",
                  ].join("\r\n");
                  const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
                  const a = document.createElement("a");
                  a.href = url; a.download = "booking.ics"; a.click();
                  URL.revokeObjectURL(url);
                }}><Download className="mr-1.5 h-4 w-4" /> .ics file</Button>
              </div>
              <div className="flex gap-2">
                <Button variant="outline" className="flex-1" disabled={busy} onClick={() => void loadSlots()}>Reschedule</Button>
                {confirmCancel ? (
                  <>
                    <Button variant="destructive" className="flex-1" disabled={busy}
                      onClick={() => void act({ action: "cancel" })}>
                      {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Confirm cancellation
                    </Button>
                    <Button variant="ghost" className="flex-1" disabled={busy} onClick={() => setConfirmCancel(false)}>
                      Keep booking
                    </Button>
                  </>
                ) : (
                  <Button variant="destructive" className="flex-1" disabled={busy}
                    onClick={() => setConfirmCancel(true)}>
                    Cancel booking
                  </Button>
                )}
              </div>
              {slots && (
                <div className="space-y-2 ms-fade-in">
                  <p className="text-sm font-medium">Pick a new time</p>
                  <div className="grid max-h-56 grid-cols-2 gap-1.5 overflow-y-auto">
                    {slots.map((s) => (
                      <Button key={s.startAt} size="sm" variant="outline" disabled={busy}
                        onClick={() => void act({ action: "reschedule", startAt: s.startAt })}>
                        {new Date(s.startAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                      </Button>
                    ))}
                    {slots.length === 0 && <p className="col-span-2 text-sm text-muted-foreground">No open times this week.</p>}
                  </div>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
