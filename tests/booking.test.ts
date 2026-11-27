/**
 * Booking core tests — runnable with `npx tsx tests/booking.test.ts`.
 * No test framework: a small check() helper, non-zero exit on failure.
 */

import { generateSlots, overlaps } from "../src/lib/booking/slots";
import { buildICS, googleCalendarUrl } from "../src/lib/booking/ics";
import { signManageToken, verifyManageToken } from "../src/lib/booking/tokens";
import type { EventTypeConfig } from "../src/lib/booking/types";

let passed = 0;
let failed = 0;

function check(name: string, condition: boolean, detail?: string): void {
  if (condition) {
    passed++;
    console.log(`ok   - ${name}`);
  } else {
    failed++;
    console.error(`FAIL - ${name}${detail ? ` :: ${detail}` : ""}`);
  }
  console.assert(condition, name);
}

const baseEvent: EventTypeConfig = {
  durationMin: 60,
  bufferBeforeMin: 0,
  bufferAfterMin: 0,
  minNoticeHours: 0,
  maxPerDay: 0,
};

function hasSlot(slots: { startAt: number }[], ms: number): boolean {
  return slots.some((s) => s.startAt === ms);
}

// ---------------------------------------------------------------- overlaps
check("overlaps: partial overlap", overlaps(0, 10, 5, 15) === true);
check("overlaps: touching half-open intervals do not overlap", overlaps(0, 10, 10, 20) === false);
check("overlaps: disjoint", overlaps(0, 10, 20, 30) === false);

// ------------------------------------------------- basic weekday window
// Monday 2026-01-05, host tz UTC, Mon 09:00-12:00, 60-min slots.
{
  const slots = generateSlots({
    rules: [{ weekday: 1, startMin: 540, endMin: 720 }],
    overrides: [],
    bookings: [],
    event: baseEvent,
    weekStartUtcMs: Date.UTC(2026, 0, 5),
    hostTimeZone: "UTC",
    nowMs: Date.UTC(2026, 0, 1),
  });
  check("basic: exactly 3 slots on Monday", slots.length === 3, `got ${slots.length}`);
  check("basic: first slot 09:00 UTC", slots[0]?.startAt === Date.UTC(2026, 0, 5, 9, 0));
  check("basic: last slot 11:00 UTC", slots[2]?.startAt === Date.UTC(2026, 0, 5, 11, 0));
  check("basic: slot duration 60m", slots[0]?.endAt === Date.UTC(2026, 0, 5, 10, 0));
}

// ------------------------------------------------------- buffer conflicts
// Booking 10:00-11:00; bufferBefore 15 means the 11:00 slot occupies
// [10:45, 12:00) and conflicts, even though 11:00 itself is free.
{
  const slots = generateSlots({
    rules: [{ weekday: 1, startMin: 540, endMin: 780 }], // 09:00-13:00
    overrides: [],
    bookings: [
      { startAt: Date.UTC(2026, 0, 5, 10, 0), endAt: Date.UTC(2026, 0, 5, 11, 0), status: "confirmed" },
    ],
    event: { ...baseEvent, bufferBeforeMin: 15 },
    weekStartUtcMs: Date.UTC(2026, 0, 5),
    hostTimeZone: "UTC",
    nowMs: Date.UTC(2026, 0, 1),
  });
  check("buffer: 09:00 slot blocked by its own end+booking start? no — 09:00 occupies [08:45,10:00), touching is fine",
    hasSlot(slots, Date.UTC(2026, 0, 5, 9, 0)));
  check("buffer: 10:00 slot blocked (direct overlap)", !hasSlot(slots, Date.UTC(2026, 0, 5, 10, 0)));
  check("buffer: 11:00 slot blocked by bufferBefore reaching into booking",
    !hasSlot(slots, Date.UTC(2026, 0, 5, 11, 0)));
  check("buffer: 12:00 slot free", hasSlot(slots, Date.UTC(2026, 0, 5, 12, 0)));
}

// bufferAfter widens a slot the same way, and cancelled bookings never block.
{
  const slots = generateSlots({
    rules: [{ weekday: 1, startMin: 540, endMin: 780 }],
    overrides: [],
    bookings: [
      { startAt: Date.UTC(2026, 0, 5, 11, 30), endAt: Date.UTC(2026, 0, 5, 12, 0), status: "confirmed" },
      { startAt: Date.UTC(2026, 0, 5, 9, 0), endAt: Date.UTC(2026, 0, 5, 10, 0), status: "cancelled" },
    ],
    event: { ...baseEvent, bufferAfterMin: 30, durationMin: 30 },
    weekStartUtcMs: Date.UTC(2026, 0, 5),
    hostTimeZone: "UTC",
    nowMs: Date.UTC(2026, 0, 1),
  });
  // Step is 30+30=60m: candidates 09:00, 10:00, 11:00, 12:00.
  check("bufferAfter: cancelled booking does not block 09:00", hasSlot(slots, Date.UTC(2026, 0, 5, 9, 0)));
  check("bufferAfter: 11:00 slot occupies to 12:00 with buffer, hits 11:30 booking",
    !hasSlot(slots, Date.UTC(2026, 0, 5, 11, 0)));
  check("bufferAfter: step skips 09:30/10:30 candidates", !hasSlot(slots, Date.UTC(2026, 0, 5, 9, 30)));
}

// -------------------------------------------------------------- min notice
{
  const slots = generateSlots({
    rules: [{ weekday: 1, startMin: 540, endMin: 720 }],
    overrides: [],
    bookings: [],
    event: { ...baseEvent, minNoticeHours: 24 },
    weekStartUtcMs: Date.UTC(2026, 0, 5),
    hostTimeZone: "UTC",
    nowMs: Date.UTC(2026, 0, 4, 10, 0), // cutoff = Mon 10:00
  });
  check("minNotice: 09:00 dropped (before now+24h)", !hasSlot(slots, Date.UTC(2026, 0, 5, 9, 0)));
  check("minNotice: 10:00 kept (exactly at cutoff)", hasSlot(slots, Date.UTC(2026, 0, 5, 10, 0)));
  check("minNotice: 11:00 kept", hasSlot(slots, Date.UTC(2026, 0, 5, 11, 0)));
}

// --------------------------------------------------------------- maxPerDay
{
  const slots = generateSlots({
    rules: [{ weekday: 1, startMin: 540, endMin: 1020 }],
    overrides: [],
    bookings: [],
    event: { ...baseEvent, maxPerDay: 2 },
    weekStartUtcMs: Date.UTC(2026, 0, 5),
    hostTimeZone: "UTC",
    nowMs: Date.UTC(2026, 0, 1),
  });
  check("maxPerDay: capped at 2 slots", slots.length === 2, `got ${slots.length}`);

  const withExisting = generateSlots({
    rules: [{ weekday: 1, startMin: 540, endMin: 1020 }],
    overrides: [],
    bookings: [
      { startAt: Date.UTC(2026, 0, 5, 15, 0), endAt: Date.UTC(2026, 0, 5, 16, 0), status: "confirmed" },
    ],
    event: { ...baseEvent, maxPerDay: 2 },
    weekStartUtcMs: Date.UTC(2026, 0, 5),
    hostTimeZone: "UTC",
    nowMs: Date.UTC(2026, 0, 1),
  });
  check("maxPerDay: existing booking consumes one of the day's places",
    withExisting.length === 1, `got ${withExisting.length}`);
}

// ------------------------------------------------------------ day-off override
{
  const slots = generateSlots({
    rules: [
      { weekday: 1, startMin: 540, endMin: 720 },
      { weekday: 2, startMin: 540, endMin: 720 },
    ],
    overrides: [{ date: "2026-01-05", kind: "off" }],
    bookings: [],
    event: baseEvent,
    weekStartUtcMs: Date.UTC(2026, 0, 5),
    hostTimeZone: "UTC",
    nowMs: Date.UTC(2026, 0, 1),
  });
  check("override off: Monday removed", !hasSlot(slots, Date.UTC(2026, 0, 5, 9, 0)));
  check("override off: Tuesday untouched", hasSlot(slots, Date.UTC(2026, 0, 6, 9, 0)));
  check("override off: only Tuesday's 3 slots remain", slots.length === 3, `got ${slots.length}`);
}

// --------------------------------------------------------- custom-hours override
{
  const slots = generateSlots({
    rules: [{ weekday: 1, startMin: 540, endMin: 720 }],
    overrides: [{ date: "2026-01-05", kind: "custom", startMin: 840, endMin: 960 }], // 14:00-16:00
    bookings: [],
    event: baseEvent,
    weekStartUtcMs: Date.UTC(2026, 0, 5),
    hostTimeZone: "UTC",
    nowMs: Date.UTC(2026, 0, 1),
  });
  check("override custom: morning rule replaced", !hasSlot(slots, Date.UTC(2026, 0, 5, 9, 0)));
  check("override custom: 14:00 present", hasSlot(slots, Date.UTC(2026, 0, 5, 14, 0)));
  check("override custom: 15:00 present, exactly 2 slots", slots.length === 2, `got ${slots.length}`);
}

// ------------------------------------------------------------- DST spring forward
// America/New_York springs forward Sun 2026-03-08 (02:00 EST -> 03:00 EDT).
// Week starting host-local Mon 2026-03-02. A 09:00 host-local slot is
// 14:00 UTC under EST (UTC-5) and 13:00 UTC under EDT (UTC-4).
{
  const allWeek = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    weekday,
    startMin: 540,
    endMin: 1020,
  }));
  const slots = generateSlots({
    rules: allWeek,
    overrides: [],
    bookings: [],
    event: baseEvent,
    weekStartUtcMs: Date.UTC(2026, 2, 2, 5, 0), // Mon 2026-03-02 00:00 EST
    hostTimeZone: "America/New_York",
    nowMs: Date.UTC(2026, 2, 1),
  });
  check("DST: Mon Mar 2 09:00 EST = 14:00 UTC", hasSlot(slots, Date.UTC(2026, 2, 2, 14, 0)));
  check("DST: Sat Mar 7 09:00 EST = 14:00 UTC", hasSlot(slots, Date.UTC(2026, 2, 7, 14, 0)));
  check("DST: Sun Mar 8 09:00 EDT = 13:00 UTC", hasSlot(slots, Date.UTC(2026, 2, 8, 13, 0)));
  check("DST: Sun Mar 8 10:00 EDT = 14:00 UTC (the 14:00 instant is 10:00, not 09:00)",
    hasSlot(slots, Date.UTC(2026, 2, 8, 14, 0)));
  const mar8NineAmUtc = slots.filter((s) => s.startAt === Date.UTC(2026, 2, 8, 13, 0));
  check("DST: exactly one Mar 8 slot at 13:00 UTC", mar8NineAmUtc.length === 1);
  check("DST: full week still yields 7 days x 8 slots", slots.length === 56, `got ${slots.length}`);
}

// --------------------------------------------------------------------- ICS
{
  const ics = buildICS({
    uid: "booking-1@mailsuite",
    title: "Intro call, with; special\nchars \\ test",
    description: "Line one\nLine two, with comma",
    location: "Room 1; Building A",
    startAt: Date.UTC(2026, 0, 5, 9, 0),
    endAt: Date.UTC(2026, 0, 5, 10, 0),
    organizerEmail: "host@example.com",
    attendeeEmail: "guest@example.com",
    method: "REQUEST",
    sequence: 0,
    nowMs: Date.UTC(2026, 0, 1, 0, 0, 0),
  });
  check("ICS: starts with VCALENDAR", ics.startsWith("BEGIN:VCALENDAR\r\n"));
  check("ICS: ends with CRLF", ics.endsWith("END:VCALENDAR\r\n"));
  check("ICS: no bare LF", !/(?<!\r)\n/.test(ics));
  check("ICS: no bare CR", !/\r(?!\n)/.test(ics));
  check("ICS: comma escaped", ics.includes("Intro call\\, with"));
  check("ICS: semicolon escaped", ics.includes("with\\; special"));
  check("ICS: newline escaped as \\n", ics.includes("special\\nchars"));
  check("ICS: backslash escaped", ics.includes("chars \\\\ test"));
  check("ICS: DTSTAMP present", ics.includes("DTSTAMP:20260101T000000Z"));
  check("ICS: DTSTART present", ics.includes("DTSTART:20260105T090000Z"));
  check("ICS: METHOD REQUEST", ics.includes("METHOD:REQUEST"));

  const cancel = buildICS({
    uid: "booking-1@mailsuite",
    title: "Intro call",
    startAt: Date.UTC(2026, 0, 5, 9, 0),
    endAt: Date.UTC(2026, 0, 5, 10, 0),
    organizerEmail: "host@example.com",
    attendeeEmail: "guest@example.com",
    method: "CANCEL",
    sequence: 1,
    nowMs: Date.UTC(2026, 0, 1),
  });
  check("ICS: CANCEL method + status", cancel.includes("METHOD:CANCEL") && cancel.includes("STATUS:CANCELLED"));

  const url = googleCalendarUrl({
    title: "Intro call",
    startAt: Date.UTC(2026, 0, 5, 9, 0),
    endAt: Date.UTC(2026, 0, 5, 10, 0),
  });
  check("ICS: Google URL shape",
    url.startsWith("https://calendar.google.com/calendar/render?") &&
      url.includes("action=TEMPLATE") &&
      url.includes("dates=20260105T090000Z%2F20260105T100000Z"));
}

// ------------------------------------------------------------------ tokens
async function tokenTests(): Promise<void> {
  const secret = "test-secret-value";
  const token = await signManageToken("booking-123", secret, 60_000);
  const parts = token.split(".");
  check("token: three dot-separated parts", parts.length === 3);
  check("token: signature is base64url (no +/=)", !/[+/=]/.test(parts[2] ?? ""));

  const verified = await verifyManageToken(token, secret);
  check("token: roundtrip verifies", verified?.bookingId === "booking-123");

  const tamperedId = token.replace("booking-123", "booking-999");
  check("token: tampered bookingId rejected", (await verifyManageToken(tamperedId, secret)) === null);

  const sig = parts[2] ?? "";
  const flipped = (sig[0] === "A" ? "B" : "A") + sig.slice(1);
  const tamperedSig = `${parts[0]}.${parts[1]}.${flipped}`;
  check("token: tampered signature rejected", (await verifyManageToken(tamperedSig, secret)) === null);

  check("token: wrong secret rejected", (await verifyManageToken(token, "other-secret")) === null);
  check("token: garbage rejected", (await verifyManageToken("not-a-token", secret)) === null);
  check("token: empty rejected", (await verifyManageToken("", secret)) === null);

  const expired = await signManageToken("booking-123", secret, -1_000);
  check("token: expired token rejected", (await verifyManageToken(expired, secret)) === null);
}

tokenTests()
  .then(() => {
    console.log(`\n${passed} passed, ${failed} failed`);
    if (failed > 0) process.exit(1);
  })
  .catch((err: unknown) => {
    console.error("token tests threw", err);
    process.exit(1);
  });
