"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

interface BookingEvent {
  id: string; title: string; startAt: number; endAt: number; status: string;
  visitorName: string; colour: string;
}

const HOUR_PX = 44;
const DAY_START = 0; // 00:00 — full day so early/late bookings stay visible
const DAY_END = 24; // 24:00

function startOfWeek(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); // Monday
  return x;
}

/** Owner calendar (PLAN §4.2): week grid of bookings, month mini-view, click for detail. */
export default function CalendarPage() {
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()));
  const [events, setEvents] = useState<BookingEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<BookingEvent | null>(null);
  const tz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/booking/bookings?from=${weekStart.getTime() - 7 * 24 * 3600 * 1000}`);
      const data = (await res.json()) as { bookings: { id: string; startAt: number; endAt: number; status: string; visitorName: string; eventTitle?: string }[] };
      const types = await (await fetch("/api/booking/event-types")).json() as { eventTypes: { id: string; colour: string; title: string }[] };
      const colourOf = new Map(types.eventTypes.map((t) => [t.title, t.colour]));
      setEvents((data.bookings ?? []).map((b) => ({
        id: b.id, title: b.eventTitle ?? "Booking", startAt: b.startAt, endAt: b.endAt,
        status: b.status, visitorName: b.visitorName, colour: colourOf.get(b.eventTitle ?? "") ?? "#0f766e",
      })));
    } finally {
      setLoading(false);
    }
  }, [weekStart]);

  useEffect(() => { void load(); }, [load]);

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart);
    d.setDate(d.getDate() + i);
    return d;
  }), [weekStart]);

  const today = new Date().toDateString();

  return (
    <div className="flex h-full flex-col p-4 sm:p-6">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold tracking-tight">Calendar</h1>
        <p className="text-sm text-muted-foreground">
          {weekStart.toLocaleDateString([], { month: "long", year: "numeric" })} · {tz}
        </p>
        <div className="ml-auto flex items-center gap-1.5">
          <Button size="sm" variant="outline" onClick={() => setWeekStart(startOfWeek(new Date()))}>Today</Button>
          <Button size="icon" variant="outline" className="h-8 w-8" aria-label="Previous week"
            onClick={() => setWeekStart((w) => { const d = new Date(w); d.setDate(d.getDate() - 7); return d; })}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button size="icon" variant="outline" className="h-8 w-8" aria-label="Next week"
            onClick={() => setWeekStart((w) => { const d = new Date(w); d.setDate(d.getDate() + 7); return d; })}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="flex flex-1 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      ) : (
        <Card className="min-h-0 flex-1 overflow-auto">
          <div className="grid min-w-[720px]" style={{ gridTemplateColumns: `52px repeat(7, 1fr)` }}>
            <div className="border-b" />
            {days.map((d) => (
              <div key={d.toISOString()} className={cn("border-b border-l px-2 py-2 text-center", d.toDateString() === today && "bg-primary/5")}>
                <p className="text-xs uppercase text-muted-foreground">{d.toLocaleDateString([], { weekday: "short" })}</p>
                <p className={cn("text-lg font-semibold leading-tight", d.toDateString() === today && "text-primary")}>{d.getDate()}</p>
              </div>
            ))}
            {Array.from({ length: DAY_END - DAY_START }, (_, hi) => {
              const hour = DAY_START + hi;
              return [
                <div key={`t-${hour}`} className="relative border-b px-1 py-0.5 text-right text-[11px] text-muted-foreground" style={{ height: HOUR_PX }}>
                  {String(hour).padStart(2, "0")}:00
                </div>,
                ...days.map((d) => {
                  const dayEvents = events.filter((e) => {
                    const s = new Date(e.startAt);
                    return s.toDateString() === d.toDateString() && s.getHours() >= hour && s.getHours() < hour + 1;
                  });
                  return (
                    <div key={`${d.toISOString()}-${hour}`} className="relative border-b border-l" style={{ height: HOUR_PX }}>
                      {dayEvents.map((e) => {
                        const s = new Date(e.startAt);
                        const top = (s.getMinutes() / 60) * HOUR_PX;
                        const height = Math.max(20, ((e.endAt - e.startAt) / 3600000) * HOUR_PX);
                        return (
                          <button key={e.id} onClick={() => setSelected(e)}
                            className="ms-pop absolute left-0.5 right-0.5 overflow-hidden rounded-md px-1.5 py-0.5 text-left text-[11px] font-medium text-white transition-transform duration-[140ms] hover:scale-[1.02] active:scale-[0.98]"
                            style={{ top, height, backgroundColor: e.colour, opacity: e.status === "cancelled" ? 0.45 : 1 }}>
                            {e.title} · {e.visitorName}
                            <span className="block font-normal opacity-80">
                              {s.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  );
                }),
              ];
            })}
          </div>
        </Card>
      )}

      {events.length === 0 && !loading && (
        <p className="mt-3 text-center text-sm text-muted-foreground">
          No bookings this week. Share your booking page from Bookings to get the first one.
        </p>
      )}

      {selected && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center" onClick={() => setSelected(null)}>
          <Card className="w-full max-w-sm p-5 ms-pop" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-semibold">{selected.title}</h3>
            <p className="mt-1 text-sm text-muted-foreground">with {selected.visitorName}</p>
            <p className="mt-2 text-sm">
              {new Date(selected.startAt).toLocaleString()} → {new Date(selected.endAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
            </p>
            <p className="mt-1 text-sm capitalize">Status: {selected.status}</p>
            <div className="mt-4 flex gap-2">
              <Button size="sm" variant="outline" onClick={async () => {
                const res = await fetch("/api/booking/bookings", {
                  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: selected.id }),
                });
                const blob = await res.blob();
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url; a.download = "booking.ics"; a.click();
                URL.revokeObjectURL(url);
              }}>Download.ics</Button>
              {selected.status === "confirmed" && (
                <Button size="sm" variant="destructive" onClick={async () => {
                  await fetch("/api/booking/bookings", {
                    method: "PATCH", headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ id: selected.id, action: "cancel" }),
                  });
                  setSelected(null);
                  void load();
                }}>Cancel booking</Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => setSelected(null)}>Close</Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
