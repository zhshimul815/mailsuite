/**
 * iCalendar (RFC 5545) generation + Google Calendar template links.
 * Pure string building — no dependencies, Workers-safe.
 */

export interface BuildICSInput {
  uid: string;
  title: string;
  description?: string;
  location?: string;
  startAt: number;
  endAt: number;
  organizerEmail: string;
  attendeeEmail: string;
  method: "REQUEST" | "CANCEL";
  sequence: number;
  /** Defaults to `Date.now()`; injectable for deterministic tests. */
  nowMs?: number;
}

/** Format an epoch-ms instant as an iCalendar UTC timestamp. */
export function formatICSDateTime(ms: number): string {
  const d = new Date(ms);
  const p = (n: number, w = 2): string => String(n).padStart(w, "0");
  return (
    `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}` +
    `T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`
  );
}

/** Escape a TEXT value per RFC 5545 §3.3.11. */
export function escapeICSText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/**
 * Fold a content line to at most 75 octets per physical line
 * (continuation lines start with a single space), per RFC 5545 §3.1.
 * Folding is done on UTF-8 byte boundaries without splitting a
 * multi-byte character.
 */
export function foldICSLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const chunks: string[] = [];
  let current = "";
  let currentBytes = 0;
  let limit = 75;
  for (const ch of line) {
    const chBytes = encoder.encode(ch).length;
    if (currentBytes + chBytes > limit) {
      chunks.push(current);
      current = ch;
      currentBytes = chBytes;
      limit = 74; // continuation lines carry a leading space
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current) chunks.push(current);
  return chunks.join("\r\n ");
}

export function buildICS(input: BuildICSInput): string {
  const nowMs = input.nowMs ?? Date.now();
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//MailSuite//Booking//EN",
    "CALSCALE:GREGORIAN",
    `METHOD:${input.method}`,
    "BEGIN:VEVENT",
    `UID:${input.uid}`,
    `DTSTAMP:${formatICSDateTime(nowMs)}`,
    `DTSTART:${formatICSDateTime(input.startAt)}`,
    `DTEND:${formatICSDateTime(input.endAt)}`,
    `SUMMARY:${escapeICSText(input.title)}`,
  ];
  if (input.description) {
    lines.push(`DESCRIPTION:${escapeICSText(input.description)}`);
  }
  if (input.location) {
    lines.push(`LOCATION:${escapeICSText(input.location)}`);
  }
  lines.push(
    `ORGANIZER:mailto:${input.organizerEmail}`,
    `ATTENDEE;RSVP=TRUE:mailto:${input.attendeeEmail}`,
    `SEQUENCE:${input.sequence}`,
    `STATUS:${input.method === "CANCEL" ? "CANCELLED" : "CONFIRMED"}`,
    "END:VEVENT",
    "END:VCALENDAR",
  );
  return lines.map(foldICSLine).join("\r\n") + "\r\n";
}

export interface GoogleCalendarUrlInput {
  title: string;
  description?: string;
  location?: string;
  startAt: number;
  endAt: number;
}

export function googleCalendarUrl(input: GoogleCalendarUrlInput): string {
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: input.title,
    dates: `${formatICSDateTime(input.startAt)}/${formatICSDateTime(input.endAt)}`,
  });
  if (input.description) params.set("details", input.description);
  if (input.location) params.set("location", input.location);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
