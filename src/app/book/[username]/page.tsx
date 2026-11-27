"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { CalendarCheck2, Clock, Loader2, MapPin } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";

interface EventTypeLite {
  id: string; title: string; slug: string; durationMin: number;
  locationType: string; locationValue: string | null; description: string | null; colour: string;
}

export default function BookIndexPage() {
  const params = useParams<{ username: string }>();
  const router = useRouter();
  const [host, setHost] = useState<{ name: string | null; username: string } | null>(null);
  const [types, setTypes] = useState<EventTypeLite[]>([]);
  const [state, setState] = useState<"loading" | "missing" | "ready">("loading");

  const load = useCallback(async () => {
    const res = await fetch(`/api/public/booking?username=${encodeURIComponent(params.username)}`);
    if (!res.ok) { setState("missing"); return; }
    const data = (await res.json()) as { user: { name: string | null; username: string }; eventTypes: EventTypeLite[] };
    setHost(data.user);
    setTypes(data.eventTypes);
    setState("ready");
  }, [params.username]);

  useEffect(() => { void load(); }, [load]);

  return (
    <main className="mx-auto min-h-screen w-full max-w-2xl px-4 py-10">
      <div className="mb-8 text-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.svg" alt="" className="mx-auto h-12 w-12" />
        {state === "loading" && <Loader2 className="mx-auto mt-6 h-6 w-6 animate-spin text-muted-foreground" />}
        {state === "missing" && (
          <>
            <h1 className="mt-4 text-xl font-semibold">Booking page not found</h1>
            <p className="mt-1 text-sm text-muted-foreground">This booking link does not exist or is no longer active.</p>
          </>
        )}
        {state === "ready" && host && (
          <>
            <h1 className="mt-4 text-2xl font-semibold tracking-tight">Book time with {host.name ?? host.username}</h1>
            <p className="mt-1 text-sm text-muted-foreground">Pick a meeting type to see available times.</p>
          </>
        )}
      </div>
      <div className="space-y-3">
        {types.map((t, i) => (
          <button key={t.id} onClick={() => router.push(`/book/${params.username}/${t.slug}`)}
            className="block w-full text-left transition-transform duration-[140ms] hover:scale-[1.01] active:scale-[0.99] ms-fade-in"
            style={{ animationDelay: `${i * 40}ms` }}>
            <Card>
              <CardContent className="flex items-center gap-4 p-4">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white" style={{ backgroundColor: t.colour }}>
                  <CalendarCheck2 className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{t.title}</span>
                  {t.description && <span className="block truncate text-sm text-muted-foreground">{t.description}</span>}
                  <span className="mt-0.5 flex items-center gap-3 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1"><Clock className="h-3 w-3" /> {t.durationMin} min</span>
                    <span className="flex items-center gap-1"><MapPin className="h-3 w-3" /> {t.locationType.replace("_", " ")}</span>
                  </span>
                </span>
              </CardContent>
            </Card>
          </button>
        ))}
        {state === "ready" && types.length === 0 && (
          <p className="text-center text-sm text-muted-foreground">No public meeting types right now.</p>
        )}
      </div>
    </main>
  );
}
