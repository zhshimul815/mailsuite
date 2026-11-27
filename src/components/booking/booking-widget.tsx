"use client";

/**
 * Public booking widget: week slot picker → details form → confirmation,
 * all on one card. Original implementation; data flows only through the
 * `getSlots` / `onBook` callbacks supplied by the host page.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Globe,
  Loader2,
  MapPin,
} from "lucide-react";
import type { Slot } from "@/lib/booking/types";
import { buildICS, googleCalendarUrl } from "@/lib/booking/ics";

export type BookResult =
  | { ok: true; manageUrl?: string }
  | { ok: false; code: "SLOT_TAKEN" | string; message: string };

export interface BookingWidgetProps {
  hostName: string;
  hostSubtitle?: string;
  eventTitle: string;
  durationMin: number;
  locationLabel?: string;
  accentColor?: string;
  /** Pre-built .ics for the confirmation download; generated from props when omitted. */
  icsText?: string;
  organizerEmail?: string;
  getSlots: (weekStartUtcMs: number) => Promise<Slot[]>;
  onBook: (input: {
    startAt: number;
    name: string;
    email: string;
    notes?: string;
  }) => Promise<BookResult>;
  formatInTimeZone?: (ms: number, timeZone: string) => string;
}

type View = "slots" | "form" | "success";

const DUR_SLOW = "var(--dur-slow, 320ms)";
const DUR_MED = "var(--dur-med, 220ms)";
const DUR_FAST = "var(--dur-fast, 140ms)";
const EASE_OUT = "var(--ease-out, cubic-bezier(0.22, 1, 0.36, 1))";
const EASE_SPRING = "var(--ease-spring, cubic-bezier(0.34, 1.4, 0.64, 1))";

function startOfCurrentWeekMs(fromMs: number): number {
  const d = new Date(fromMs);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - d.getDay()); // back to Sunday
  return d.getTime();
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function BookingWidget(props: BookingWidgetProps) {
  const {
    hostName,
    hostSubtitle,
    eventTitle,
    durationMin,
    locationLabel,
    accentColor,
    icsText,
    organizerEmail,
    getSlots,
    onBook,
    formatInTimeZone,
  } = props;

  const visitorTimeZone = useMemo(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    [],
  );
  const reducedMotion = useMemo(() => prefersReducedMotion(), []);

  const [firstWeekStart] = useState<number>(() => startOfCurrentWeekMs(Date.now()));
  const [weekStart, setWeekStart] = useState<number>(firstWeekStart);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [loadedWeek, setLoadedWeek] = useState<number | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [entered, setEntered] = useState<boolean>(false);
  const loading = loadedWeek !== weekStart;

  const [view, setView] = useState<View>("slots");
  const [selected, setSelected] = useState<Slot | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [manageUrl, setManageUrl] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; email?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const requestId = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const id = ++requestId.current;
    getSlots(weekStart).then(
      (result) => {
        if (cancelled || requestId.current !== id) return;
        setSlots([...result].sort((a, b) => a.startAt - b.startAt));
        setLoadError(null);
        setLoadedWeek(weekStart);
      },
      () => {
        if (cancelled || requestId.current !== id) return;
        setSlots([]);
        setLoadError("Times could not be loaded. Please try again.");
        setLoadedWeek(weekStart);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [getSlots, weekStart, reloadNonce]);

  useEffect(() => {
    if (loading) return;
    const raf = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(raf);
  }, [loading, slots]);

  const timeLabel = useCallback(
    (ms: number): string => {
      if (formatInTimeZone) return formatInTimeZone(ms, visitorTimeZone);
      return new Intl.DateTimeFormat(undefined, {
        hour: "numeric",
        minute: "2-digit",
        timeZone: visitorTimeZone,
      }).format(new Date(ms));
    },
    [formatInTimeZone, visitorTimeZone],
  );

  const dayLabel = useCallback(
    (ms: number): string =>
      new Intl.DateTimeFormat(undefined, {
        weekday: "long",
        month: "long",
        day: "numeric",
        timeZone: visitorTimeZone,
      }).format(new Date(ms)),
    [visitorTimeZone],
  );

  const fullLabel = useCallback(
    (slot: Slot): string =>
      `${dayLabel(slot.startAt)} at ${timeLabel(slot.startAt)} – ${timeLabel(slot.endAt)}`,
    [dayLabel, timeLabel],
  );

  const grouped = useMemo(() => {
    const groups = new Map<string, { label: string; slots: Slot[] }>();
    const keyFmt = new Intl.DateTimeFormat("en-CA", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      timeZone: visitorTimeZone,
    });
    for (const slot of slots) {
      const key = keyFmt.format(new Date(slot.startAt));
      const existing = groups.get(key);
      if (existing) existing.slots.push(slot);
      else groups.set(key, { label: dayLabel(slot.startAt), slots: [slot] });
    }
    return [...groups.values()];
  }, [slots, visitorTimeZone, dayLabel]);

  const weekRangeLabel = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      timeZone: visitorTimeZone,
    });
    const end = weekStart + 6 * 24 * 60 * 60 * 1000;
    return `${fmt.format(new Date(weekStart))} – ${fmt.format(new Date(end))}`;
  }, [weekStart, visitorTimeZone]);

  const canGoPrev = weekStart > firstWeekStart;

  function pickSlot(slot: Slot) {
    setSelected(slot);
    setNotice(null);
    setFormError(null);
    setView("form");
  }

  function validate(): boolean {
    const errors: { name?: string; email?: string } = {};
    if (!name.trim()) errors.name = "Please enter your name.";
    if (!email.trim()) errors.email = "Please enter your email address.";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))
      errors.email = "Please enter a valid email address.";
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selected || submitting) return;
    if (!validate()) return;
    setSubmitting(true);
    setFormError(null);
    try {
      const result = await onBook({
        startAt: selected.startAt,
        name: name.trim(),
        email: email.trim(),
        notes: notes.trim() ? notes.trim() : undefined,
      });
      if (result.ok) {
        setManageUrl(result.manageUrl ?? null);
        setView("success");
        return;
      }
      if (result.code === "SLOT_TAKEN") {
        const takenStart = selected.startAt;
        setSlots((prev) => prev.filter((s) => s.startAt !== takenStart));
        setSelected(null);
        setNotice(
          result.message ||
            "That time was just booked by someone else. Please pick another time.",
        );
        setView("slots");
        return;
      }
      setFormError(result.message || "Booking failed. Please try again.");
    } catch {
      setFormError("Booking failed. Please check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  function downloadICS() {
    if (!selected) return;
    const text =
      icsText ??
      buildICS({
        uid: `${typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${selected.startAt}`}@mailsuite`,
        title: eventTitle,
        description: `Booking with ${hostName}`,
        location: locationLabel,
        startAt: selected.startAt,
        endAt: selected.endAt,
        organizerEmail: organizerEmail ?? email.trim(),
        attendeeEmail: email.trim(),
        method: "REQUEST",
        sequence: 0,
      });
    const blob = new Blob([text], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "booking.ics";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  const accentStyle: React.CSSProperties | undefined = accentColor
    ? ({ "--booking-accent": accentColor } as React.CSSProperties)
    : undefined;

  return (
    <section
      aria-label={`Book ${eventTitle} with ${hostName}`}
      className="w-full max-w-xl rounded-xl border border-border bg-card text-card-foreground shadow-sm"
      style={accentStyle}
    >
      <header className="border-b border-border px-6 py-5">
        <p className="text-sm font-medium text-muted-foreground">{hostName}</p>
        {hostSubtitle ? (
          <p className="text-sm text-muted-foreground">{hostSubtitle}</p>
        ) : null}
        <h2 className="mt-1 text-xl font-semibold text-foreground">{eventTitle}</h2>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <Clock className="h-4 w-4" aria-hidden /> {durationMin} minutes
          </span>
          {locationLabel ? (
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="h-4 w-4" aria-hidden /> {locationLabel}
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1.5">
            <Globe className="h-4 w-4" aria-hidden /> {visitorTimeZone}
          </span>
        </div>
      </header>

      <div
        className="px-6 py-5"
        style={{
          transitionProperty: "opacity, transform",
          transitionDuration: reducedMotion ? "0ms" : DUR_SLOW,
          transitionTimingFunction: EASE_OUT,
        }}
      >
        {view === "success" && selected ? (
          <div role="status" className="text-center">
            <span
              className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary text-primary-foreground"
              style={{
                transitionProperty: "transform",
                transitionDuration: reducedMotion ? "0ms" : DUR_MED,
                transitionTimingFunction: EASE_SPRING,
                transform: entered || reducedMotion ? "scale(1)" : "scale(0.8)",
              }}
            >
              <Check className="h-6 w-6" aria-hidden />
            </span>
            <h3 className="mt-4 text-lg font-semibold text-foreground">You are booked</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              {eventTitle} with {hostName}
            </p>
            <p className="mt-2 text-sm font-medium text-foreground">{fullLabel(selected)}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              A confirmation has been sent to {email.trim()}.
            </p>
            {manageUrl ? (
              <p className="mt-2 text-sm">
                <a href={manageUrl} className="font-medium text-primary underline underline-offset-4">
                  Manage your booking
                </a>{" "}
                <span className="text-muted-foreground">— reschedule or cancel with this link.</span>
              </p>
            ) : null}
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <a
                className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
                href={googleCalendarUrl({
                  title: eventTitle,
                  description: `Booking with ${hostName}`,
                  location: locationLabel,
                  startAt: selected.startAt,
                  endAt: selected.endAt,
                })}
                target="_blank"
                rel="noopener noreferrer"
              >
                <CalendarPlus className="h-4 w-4" aria-hidden /> Add to Google Calendar
              </a>
              <button
                type="button"
                onClick={downloadICS}
                className="inline-flex items-center gap-2 rounded-md border border-border bg-background px-4 py-2 text-sm font-medium text-foreground"
              >
                <Download className="h-4 w-4" aria-hidden /> Download .ics
              </button>
            </div>
          </div>
        ) : view === "form" && selected ? (
          <form onSubmit={handleSubmit} noValidate>
            <button
              type="button"
              onClick={() => setView("slots")}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground"
              style={{ transitionDuration: reducedMotion ? "0ms" : DUR_FAST }}
            >
              <ArrowLeft className="h-4 w-4" aria-hidden /> Choose a different time
            </button>
            <div className="mt-3 rounded-lg border border-border bg-muted/40 px-4 py-3">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Selected time
              </p>
              <p className="mt-0.5 text-sm font-semibold text-foreground">
                {fullLabel(selected)}
              </p>
              <p className="text-xs text-muted-foreground">Times shown in {visitorTimeZone}</p>
            </div>

            <div className="mt-4 space-y-4">
              <div>
                <label htmlFor="booking-name" className="text-sm font-medium text-foreground">
                  Your name
                </label>
                <input
                  id="booking-name"
                  type="text"
                  autoComplete="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  aria-invalid={fieldErrors.name ? true : undefined}
                  aria-describedby={fieldErrors.name ? "booking-name-error" : undefined}
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                />
                {fieldErrors.name ? (
                  <p id="booking-name-error" role="alert" className="mt-1 text-sm text-destructive">
                    {fieldErrors.name}
                  </p>
                ) : null}
              </div>
              <div>
                <label htmlFor="booking-email" className="text-sm font-medium text-foreground">
                  Email address
                </label>
                <input
                  id="booking-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  aria-invalid={fieldErrors.email ? true : undefined}
                  aria-describedby={fieldErrors.email ? "booking-email-error" : undefined}
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                />
                {fieldErrors.email ? (
                  <p id="booking-email-error" role="alert" className="mt-1 text-sm text-destructive">
                    {fieldErrors.email}
                  </p>
                ) : null}
              </div>
              <div>
                <label htmlFor="booking-notes" className="text-sm font-medium text-foreground">
                  Notes <span className="font-normal text-muted-foreground">(optional)</span>
                </label>
                <textarea
                  id="booking-notes"
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                />
              </div>
            </div>

            {formError ? (
              <p role="alert" className="mt-4 flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {formError}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={submitting}
              className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground disabled:opacity-60"
              style={{ transitionDuration: reducedMotion ? "0ms" : DUR_FAST, minWidth: "10rem" }}
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Booking…
                </>
              ) : (
                "Confirm booking"
              )}
            </button>
          </form>
        ) : (
          <div>
            <div className="flex items-center justify-between">
              <button
                type="button"
                disabled={!canGoPrev}
                onClick={() => {
                  setEntered(false);
                  setWeekStart((w) => w - 7 * 24 * 60 * 60 * 1000);
                }}
                className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1.5 text-sm text-foreground disabled:opacity-40"
                aria-label="Previous week"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden /> Prev
              </button>
              <p className="text-sm font-medium text-foreground" aria-live="polite">
                {weekRangeLabel}
              </p>
              <button
                type="button"
                onClick={() => {
                  setEntered(false);
                  setWeekStart((w) => w + 7 * 24 * 60 * 60 * 1000);
                }}
                className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1.5 text-sm text-foreground"
                aria-label="Next week"
              >
                Next <ChevronRight className="h-4 w-4" aria-hidden />
              </button>
            </div>

            {notice ? (
              <p role="alert" className="mt-4 flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {notice}
              </p>
            ) : null}

            {loading ? (
              <div className="mt-5 space-y-4" aria-label="Loading available times">
                {[0, 1].map((row) => (
                  <div key={row}>
                    <div className="h-4 w-40 animate-pulse rounded bg-muted" />
                    <div className="mt-2 flex flex-wrap gap-2">
                      {[0, 1, 2].map((cell) => (
                        <div key={cell} className="h-9 w-24 animate-pulse rounded-md bg-muted" />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : loadError ? (
              <div className="mt-5 text-center">
                <p role="alert" className="text-sm text-destructive">{loadError}</p>
                <button
                  type="button"
                  onClick={() => {
                    setLoadedWeek(null);
                    setReloadNonce((n) => n + 1);
                  }}
                  className="mt-3 rounded-md border border-border bg-background px-4 py-2 text-sm font-medium text-foreground"
                >
                  Try again
                </button>
              </div>
            ) : grouped.length === 0 ? (
              <p className="mt-5 text-center text-sm text-muted-foreground">
                No times are available this week. Try the next week.
              </p>
            ) : (
              <div className="mt-5 space-y-5">
                {grouped.map((group) => (
                  <div key={group.label}>
                    <h3 className="text-sm font-semibold text-foreground">{group.label}</h3>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {group.slots.map((slot, i) => (
                        <button
                          key={slot.startAt}
                          type="button"
                          onClick={() => pickSlot(slot)}
                          className="rounded-md border border-border bg-background px-3 py-2 text-sm font-medium text-foreground hover:bg-accent hover:text-accent-foreground"
                          style={{
                            opacity: entered || reducedMotion ? 1 : 0,
                            transform:
                              entered || reducedMotion ? "translateY(0)" : "translateY(4px)",
                            transitionProperty: "opacity, transform, background-color",
                            transitionDuration: reducedMotion ? "0ms" : DUR_FAST,
                            transitionDelay: reducedMotion
                              ? "0ms"
                              : `${Math.min(i, 6) * 24}ms`,
                            transitionTimingFunction: EASE_OUT,
                            ...(accentColor && selected?.startAt === slot.startAt
                              ? { borderColor: accentColor }
                              : {}),
                          }}
                        >
                          {timeLabel(slot.startAt)}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <p className="mt-5 text-xs text-muted-foreground">
              Times are shown in your timezone, {visitorTimeZone}.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

export default BookingWidget;
