"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { BookingWidget, type BookResult } from "@/components/booking/booking-widget";
import type { Slot } from "@/lib/booking/types";

interface EventFull {
  id: string; title: string; slug: string; durationMin: number;
  locationType: string; locationValue: string | null; description: string | null; colour: string;
}

export default function BookEventPage() {
  const params = useParams<{ username: string; eventSlug: string }>();
  const [event, setEvent] = useState<EventFull | null>(null);
  const [hostName, setHostName] = useState("");
  const [state, setState] = useState<"loading" | "missing" | "ready">("loading");

  useEffect(() => {
    (async () => {
      const res = await fetch(`/api/public/booking?username=${encodeURIComponent(params.username)}`);
      if (!res.ok) { setState("missing"); return; }
      const data = (await res.json()) as { user: { name: string | null } };
      setHostName(data.user.name ?? params.username);
      const ev = await fetch(`/api/public/booking?username=${encodeURIComponent(params.username)}&slug=${encodeURIComponent(params.eventSlug)}`);
      if (!ev.ok) { setState("missing"); return; }
      const evData = (await ev.json()) as { event: EventFull };
      setEvent(evData.event);
      setState("ready");
    })().catch(() => setState("missing"));
  }, [params.username, params.eventSlug]);

  const getSlots = useCallback(async (weekStartUtcMs: number): Promise<Slot[]> => {
    const res = await fetch(
      `/api/public/booking?username=${encodeURIComponent(params.username)}&slug=${encodeURIComponent(params.eventSlug)}&week=${weekStartUtcMs}`,
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { slots: Slot[] };
    return data.slots ?? [];
  }, [params.username, params.eventSlug]);

  const onBook = useCallback(async (input: { startAt: number; name: string; email: string; notes?: string }): Promise<BookResult> => {
    const res = await fetch("/api/public/booking", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: params.username, slug: params.eventSlug, startAt: input.startAt,
        name: input.name, email: input.email, notes: input.notes,
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string; manageUrl?: string };
    if (!res.ok || !data.ok) {
      return { ok: false, code: "failed", message: data.error ?? "That time was just taken. Pick another slot." };
    }
    return { ok: true, manageUrl: data.manageUrl };
  }, [params.username, params.eventSlug]);

  if (state === "loading") {
    return <main className="flex min-h-screen items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></main>;
  }
  if (state === "missing" || !event) {
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-md flex-col items-center justify-center px-4 text-center">
        <h1 className="text-xl font-semibold">Booking page not found</h1>
        <p className="mt-1 text-sm text-muted-foreground">This meeting type does not exist or is no longer public.</p>
      </main>
    );
  }

  const locationLabel = event.locationType === "link" || event.locationType === "video_link"
    ? (event.locationValue ?? "Video call — link in the confirmation email")
    : event.locationType === "phone" ? "Phone call" : (event.locationValue ?? "In person");

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl items-center px-4 py-8">
      <div className="w-full">
        <BookingWidget
          hostName={hostName}
          hostSubtitle={event.description ?? undefined}
          eventTitle={event.title}
          durationMin={event.durationMin}
          locationLabel={locationLabel}
          accentColor={event.colour}
          getSlots={getSlots}
          onBook={onBook}
        />
        <p className="mt-4 text-center text-xs text-muted-foreground">
          Confirmation and reminder emails include an .ics file and a link to cancel or reschedule.
        </p>
      </div>
    </main>
  );
}
