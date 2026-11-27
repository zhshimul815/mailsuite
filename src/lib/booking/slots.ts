/**
 * Pure slot-generation engine.
 *
 * Model: weekly availability rules are wall-clock windows in the host's
 * IANA timezone. Each host-local calendar day in the requested 7-day
 * window is expanded independently: the wall-clock start of every
 * candidate is converted to a UTC instant with `Intl` APIs, so a week
 * that contains a DST transition produces slots whose UTC offsets shift
 * exactly when the host's offset shifts — the local start time stays
 * pinned (09:00 stays 09:00, its UTC instant moves by the DST delta).
 *
 * Conflict model: a candidate occupies
 *   [start - bufferBefore, end + bufferAfter)
 * for overlap checks against confirmed bookings, while the step between
 * consecutive candidates is `duration + bufferAfter` so back-to-back
 * bookings keep the trailing buffer of the previous one.
 */

import type {
  AvailabilityOverride,
  GenerateSlotsInput,
  Slot,
} from "./types";

export type {
  AvailabilityOverride,
  AvailabilityRule,
  EventTypeConfig,
  ExistingBooking,
  GenerateSlotsInput,
  Slot,
} from "./types";

/** Half-open interval overlap: [aStart, aEnd) vs [bStart, bEnd). */
export function overlaps(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export interface ZonedDateParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  weekday: number; // 0 = Sunday
  hour: number; // 0-23
  minute: number;
  second: number;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
      weekday: "short",
    });
    formatterCache.set(timeZone, fmt);
  }
  return fmt;
}

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

/** Wall-clock parts of a UTC instant as seen in `timeZone`. */
export function zonedDateParts(ms: number, timeZone: string): ZonedDateParts {
  const parts = getFormatter(timeZone).formatToParts(new Date(ms));
  const get = (type: string): string =>
    parts.find((p) => p.type === type)?.value ?? "";
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    weekday: WEEKDAY_INDEX[get("weekday")] ?? 0,
    // `h23` can emit "24" for midnight in some ICU versions; normalise.
    hour: Number(get("hour")) % 24,
    minute: Number(get("minute")),
    second: Number(get("second")),
  };
}

/**
 * Offset of `timeZone` at instant `ms`, in milliseconds:
 * (wall time reinterpreted as UTC) − (actual UTC instant).
 * e.g. -5h for EST, +5:30 for Asia/Kolkata.
 */
export function getTimeZoneOffsetMs(ms: number, timeZone: string): number {
  const p = zonedDateParts(ms, timeZone);
  const wallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wallAsUtc - Math.floor(ms / 1000) * 1000;
}

/**
 * Convert a host-local wall time to its UTC epoch ms.
 *
 * The offset depends on the (unknown) answer, so iterate: start from the
 * wall time read as UTC, subtract the offset observed there, and repeat
 * until stable. Three rounds converge for every real timezone, including
 * across a DST jump, because the offset function is piecewise constant
 * and the correction lands inside the correct piece on the second pass
 * for any wall time that actually exists.
 */
export function zonedTimeToUtcMs(
  year: number,
  month: number, // 1-12
  day: number,
  minuteOfDay: number,
  timeZone: string,
): number {
  const hour = Math.floor(minuteOfDay / 60);
  const minute = minuteOfDay - hour * 60;
  const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
  let guess = wallAsUtc;
  for (let i = 0; i < 3; i++) {
    const next = wallAsUtc - getTimeZoneOffsetMs(guess, timeZone);
    if (next === guess) break;
    guess = next;
  }
  return guess;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

/** `yyyy-mm-dd` for a calendar date (no timezone involved). */
export function dateKey(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/** Host-local `yyyy-mm-dd` containing instant `ms` in `timeZone`. */
export function zonedDateKey(ms: number, timeZone: string): string {
  const p = zonedDateParts(ms, timeZone);
  return dateKey(p.year, p.month, p.day);
}

interface CalendarDate {
  year: number;
  month: number;
  day: number;
  weekday: number;
}

function addDays(date: CalendarDate, days: number): CalendarDate {
  const d = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    weekday: d.getUTCDay(),
  };
}

const MIN_MS = 60_000;

/**
 * Generate bookable slots for the 7 host-local days starting on the
 * host-local date that contains `weekStartUtcMs`.
 */
export function generateSlots(input: GenerateSlotsInput): Slot[] {
  const { rules, overrides, bookings, event, weekStartUtcMs, hostTimeZone, nowMs } =
    input;

  if (event.durationMin <= 0) return [];
  const stepMin = event.durationMin + Math.max(0, event.bufferAfterMin);
  if (stepMin <= 0) return [];

  const overrideByDate = new Map<string, AvailabilityOverride>();
  for (const o of overrides) overrideByDate.set(o.date, o);

  const confirmed = bookings.filter((b) => b.status === "confirmed");

  // Existing confirmed bookings per host-local day, for maxPerDay.
  const bookedPerDay = new Map<string, number>();
  for (const b of confirmed) {
    const key = zonedDateKey(b.startAt, hostTimeZone);
    bookedPerDay.set(key, (bookedPerDay.get(key) ?? 0) + 1);
  }

  const earliestStart = nowMs + event.minNoticeHours * 60 * MIN_MS;

  const startParts = zonedDateParts(weekStartUtcMs, hostTimeZone);
  let cursor: CalendarDate = {
    year: startParts.year,
    month: startParts.month,
    day: startParts.day,
    weekday: startParts.weekday,
  };

  const slots: Slot[] = [];

  for (let dayIndex = 0; dayIndex < 7; dayIndex++) {
    const date = cursor;
    cursor = addDays(cursor, 1);
    const key = dateKey(date.year, date.month, date.day);

    // Resolve this day's windows: an override wins over the weekly rules.
    let windows: Array<{ startMin: number; endMin: number }>;
    const override = overrideByDate.get(key);
    if (override) {
      if (override.kind === "off") continue;
      if (
        override.startMin === undefined ||
        override.endMin === undefined ||
        override.endMin <= override.startMin
      ) {
        continue;
      }
      windows = [{ startMin: override.startMin, endMin: override.endMin }];
    } else {
      windows = rules
        .filter((r) => r.weekday === date.weekday && r.endMin > r.startMin)
        .map((r) => ({ startMin: r.startMin, endMin: r.endMin }))
        .sort((a, b) => a.startMin - b.startMin);
      if (windows.length === 0) continue;
    }

    const alreadyBooked = bookedPerDay.get(key) ?? 0;
    const dayAllowance =
      event.maxPerDay > 0 ? Math.max(0, event.maxPerDay - alreadyBooked) : Infinity;
    if (dayAllowance === 0) continue;
    let emittedToday = 0;

    for (const window of windows) {
      for (
        let startMin = window.startMin;
        startMin + event.durationMin <= window.endMin;
        startMin += stepMin
      ) {
        if (emittedToday >= dayAllowance) break;

        const startAt = zonedTimeToUtcMs(
          date.year,
          date.month,
          date.day,
          startMin,
          hostTimeZone,
        );
        const endAt = startAt + event.durationMin * MIN_MS;

        if (startAt < earliestStart) continue;

        const bufferedStart = startAt - event.bufferBeforeMin * MIN_MS;
        const bufferedEnd = endAt + event.bufferAfterMin * MIN_MS;
        const blocked = confirmed.some((b) =>
          overlaps(bufferedStart, bufferedEnd, b.startAt, b.endAt),
        );
        if (blocked) continue;

        slots.push({ startAt, endAt });
        emittedToday++;
      }
      if (emittedToday >= dayAllowance) break;
    }
  }

  slots.sort((a, b) => a.startAt - b.startAt);
  return slots;
}
