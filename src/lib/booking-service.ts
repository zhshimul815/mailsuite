import { appSecret, type MailSuiteEnv } from "./bindings";
import { hashToken, randomId } from "./crypto";
import { n, parseJson, s, sn, type SqlDb } from "./db";
import * as repo from "./repository";
import { getSettings } from "./settings";
import { generateSlots, overlaps } from "./booking/slots";
import { buildICS, googleCalendarUrl } from "./booking/ics";
import { signManageToken, verifyManageToken } from "./booking/tokens";
import type { AvailabilityOverride, AvailabilityRule, EventTypeConfig } from "./booking/types";
import { insertInboxNotice } from "./notices";
import { sendSystemEmail } from "./mail-service";

export interface EventTypeRow {
  id: string;
  userId: string;
  title: string;
  slug: string;
  durationMin: number;
  bufferBefore: number;
  bufferAfter: number;
  minNoticeH: number;
  maxPerDay: number | null;
  locationType: string;
  locationValue: string | null;
  description: string | null;
  questions: { label: string; type: string; required: boolean }[];
  isPublic: boolean;
  colour: string;
}

export interface BookingRow {
  id: string;
  eventTypeId: string;
  userId: string;
  visitorName: string;
  visitorEmail: string;
  startAt: number;
  endAt: number;
  visitorTz: string;
  status: string;
  answers: Record<string, string>;
  notes: string | null;
  remindersSent: string[];
  createdAt: number;
  eventTitle?: string;
}

export const mapEventType = (r: Record<string, unknown>): EventTypeRow => ({
  id: s(r.id), userId: s(r.user_id), title: s(r.title), slug: s(r.slug),
  durationMin: n(r.duration_min), bufferBefore: n(r.buffer_before), bufferAfter: n(r.buffer_after),
  minNoticeH: n(r.min_notice_h), maxPerDay: r.max_per_day == null ? null : n(r.max_per_day),
  locationType: s(r.location_type), locationValue: sn(r.location_value), description: sn(r.description),
  questions: parseJson(r.questions, []), isPublic: Number(r.is_public ?? 1) !== 0, colour: s(r.colour),
});

export const mapBooking = (r: Record<string, unknown>): BookingRow => ({
  id: s(r.id), eventTypeId: s(r.event_type_id), userId: s(r.user_id),
  visitorName: s(r.visitor_name), visitorEmail: s(r.visitor_email),
  startAt: n(r.start_at), endAt: n(r.end_at), visitorTz: s(r.visitor_tz),
  status: s(r.status), answers: parseJson(r.answers, {}), notes: sn(r.notes),
  remindersSent: parseJson<string[]>(r.reminders_sent, []), createdAt: n(r.created_at),
  eventTitle: r.event_title != null ? s(r.event_title) : undefined,
});

export async function listEventTypes(db: SqlDb, userId: string, pub?: boolean): Promise<EventTypeRow[]> {
  const rows = await db.all(
    `SELECT * FROM event_types WHERE user_id = ? ${pub ? "AND is_public = 1" : ""} ORDER BY created_at ASC`,
    userId,
  );
  return rows.map(mapEventType);
}

export async function getEventType(db: SqlDb, userId: string, slug: string): Promise<EventTypeRow | null> {
  const r = await db.first("SELECT * FROM event_types WHERE user_id = ? AND slug = ?", userId, slug);
  return r ? mapEventType(r) : null;
}

export async function getSchedule(db: SqlDb, userId: string) {
  const schedule = await db.first<{ id: string; timezone: string; name: string }>(
    "SELECT * FROM availability_schedules WHERE user_id = ? AND is_default = 1 LIMIT 1", userId,
  );
  if (!schedule) return null;
  const rules = (await db.all(
    "SELECT weekday, start_min, end_min FROM availability_rules WHERE schedule_id = ?", schedule.id,
  )).map((r): AvailabilityRule => ({ weekday: n(r.weekday), startMin: n(r.start_min), endMin: n(r.end_min) }));
  const overrides = (await db.all(
    "SELECT date, kind, start_min, end_min FROM availability_overrides WHERE schedule_id = ?", schedule.id,
  )).map((r): AvailabilityOverride => ({
    date: s(r.date), kind: s(r.kind) as "off" | "custom",
    startMin: r.start_min == null ? undefined : n(r.start_min),
    endMin: r.end_min == null ? undefined : n(r.end_min),
  }));
  return { id: schedule.id, timezone: schedule.timezone, name: schedule.name, rules, overrides };
}

export async function listBookingsForStaff(db: SqlDb, userId: string, fromMs?: number): Promise<BookingRow[]> {
  const rows = fromMs
    ? await db.all(
        `SELECT b.*, e.title AS event_title FROM bookings b JOIN event_types e ON e.id = b.event_type_id
         WHERE b.user_id = ? AND b.end_at >= ? ORDER BY b.start_at ASC LIMIT 500`, userId, fromMs)
    : await db.all(
        `SELECT b.*, e.title AS event_title FROM bookings b JOIN event_types e ON e.id = b.event_type_id
         WHERE b.user_id = ? ORDER BY b.start_at DESC LIMIT 500`, userId);
  return rows.map(mapBooking);
}

export async function computeSlots(db: SqlDb, event: EventTypeRow, weekStartUtcMs: number) {
  const schedule = await getSchedule(db, event.userId);
  if (!schedule) return { slots: [], timezone: "UTC" };
  const bookings = (await db.all(
    "SELECT start_at, end_at, status FROM bookings WHERE user_id = ? AND status = 'confirmed' AND end_at >= ? AND start_at <= ?",
    event.userId, weekStartUtcMs - 24 * 3600 * 1000, weekStartUtcMs + 8 * 24 * 3600 * 1000,
  )).map((r) => ({ startAt: n(r.start_at), endAt: n(r.end_at), status: s(r.status) }));
  const cfg: EventTypeConfig = {
    durationMin: event.durationMin, bufferBeforeMin: event.bufferBefore,
    bufferAfterMin: event.bufferAfter, minNoticeHours: event.minNoticeH, maxPerDay: event.maxPerDay ?? 0,
  };
  const slots = generateSlots({
    rules: schedule.rules, overrides: schedule.overrides, bookings, event: cfg,
    weekStartUtcMs, hostTimeZone: schedule.timezone, nowMs: Date.now(),
  });
  return { slots, timezone: schedule.timezone };
}

export class SlotTakenError extends Error {
  constructor() { super("That time was just taken. Pick another slot."); this.name = "SlotTakenError"; }
}

export async function createBooking(db: SqlDb, env: MailSuiteEnv, input: {
  event: EventTypeRow;
  startAt: number;
  visitorName: string;
  visitorEmail: string;
  visitorTz: string;
  notes?: string;
  answers?: Record<string, string>;
}): Promise<BookingRow & { manageToken: string }> {
  const { event } = input;
  const endAt = input.startAt + event.durationMin * 60_000;
  // Transactional conflict check at write time (PLAN §8.3). D1 batch = one transaction.
  const conflicts = await db.all(
    "SELECT start_at, end_at FROM bookings WHERE user_id = ? AND status = 'confirmed'",
    event.userId,
  );
  for (const c of conflicts) {
    const cs = n(c.start_at) - event.bufferBefore * 60_000;
    const ce = n(c.end_at) + event.bufferAfter * 60_000;
    if (overlaps(input.startAt, endAt, cs, ce)) throw new SlotTakenError();
  }
  const id = randomId();
  const secret = appSecret(env);
  const token = await signManageToken(id, secret, 1000 * 60 * 60 * 24 * 365);
  const tokenHash = await hashToken(`manage:${token}`, secret);
  await db.run(
    `INSERT INTO bookings (id, event_type_id, user_id, visitor_name, visitor_email, start_at, end_at,
       visitor_tz, status, answers, notes, cancel_token_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?, ?, ?)`,
    id, event.id, event.userId, input.visitorName, input.visitorEmail.toLowerCase(), input.startAt, endAt,
    input.visitorTz, JSON.stringify(input.answers ?? {}), input.notes ?? null, tokenHash, Date.now(),
  );
  const row = await db.first("SELECT * FROM bookings WHERE id = ?", id);
  const booking = mapBooking(row!);
  await sendBookingEmails(db, env, booking, event, token, "confirmation").catch(() => undefined);
  await fireWebhooksSafe(db, env, booking, event);
  return { ...booking, manageToken: token };
}

export async function getBookingByManageToken(db: SqlDb, env: MailSuiteEnv, token: string): Promise<BookingRow | null> {
  const verified = await verifyManageToken(token, appSecret(env));
  if (!verified) return null;
  const r = await db.first("SELECT * FROM bookings WHERE id = ?", verified.bookingId);
  return r ? mapBooking(r) : null;
}

export async function cancelBooking(db: SqlDb, env: MailSuiteEnv, booking: BookingRow, reason?: string): Promise<void> {
  await db.run("UPDATE bookings SET status = 'cancelled' WHERE id = ?", booking.id);
  const event = await getEventTypeById(db, booking.eventTypeId);
  if (event) {
    await sendBookingEmails(db, env, { ...booking, status: "cancelled" }, event, null, "cancellation").catch(() => undefined);
  }
  void reason;
}

export async function getBookingById(db: SqlDb, id: string): Promise<BookingRow | null> {
  const r = await db.first("SELECT * FROM bookings WHERE id = ?", id);
  return r ? mapBooking(r) : null;
}

export async function getEventTypeById(db: SqlDb, id: string): Promise<EventTypeRow | null> {
  const r = await db.first("SELECT * FROM event_types WHERE id = ?", id);
  return r ? mapEventType(r) : null;
}

function fmtTime(ms: number, tz: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  }).format(new Date(ms));
}

export async function sendBookingEmails(
  db: SqlDb, env: MailSuiteEnv, booking: BookingRow, event: EventTypeRow,
  manageToken: string | null, kind: "confirmation" | "cancellation" | "reminder",
): Promise<void> {
  const settings = await getSettings(db);
  const appName = settings.branding.appName;
  const staff = await repo.getUserById(db, booking.userId);
  const location = event.locationType === "link" && event.locationValue
    ? event.locationValue : event.locationType.replace("_", " ");
  const ics = buildICS({
    uid: `${booking.id}@mailsuite`,
    title: event.title,
    description: `${event.title} with ${staff?.name ?? "host"}`,
    location,
    startAt: booking.startAt,
    endAt: booking.endAt,
    organizerEmail: staff?.email ?? "",
    attendeeEmail: booking.visitorEmail,
    method: kind === "cancellation" ? "CANCEL" : "REQUEST",
    sequence: kind === "cancellation" ? 1 : 0,
  });
  const manageUrl = manageToken ? `${env.NEXT_PUBLIC_APP_URL ?? ""}/book/manage/${manageToken}` : "";
  const whenVisitor = fmtTime(booking.startAt, booking.visitorTz);
  const subject = kind === "cancellation"
    ? `Cancelled: ${event.title} on ${whenVisitor}`
    : kind === "reminder"
      ? `Reminder: ${event.title} on ${whenVisitor}`
      : `Confirmed: ${event.title} on ${whenVisitor}`;
  const html = `<div style="font-family:system-ui,sans-serif;max-width:560px">
    <h2 style="margin:0 0 8px">${escapeHtml(event.title)}</h2>
    <p><strong>When:</strong> ${escapeHtml(whenVisitor)} (${escapeHtml(booking.visitorTz)})</p>
    <p><strong>Where:</strong> ${escapeHtml(location)}</p>
    ${manageUrl ? `<p><a href="${manageUrl}">Cancel or reschedule</a></p>` : ""}
    <p style="color:#666;font-size:12px">${escapeHtml(appName)} booking</p></div>`;
  const text = `${event.title}\nWhen: ${whenVisitor} (${booking.visitorTz})\nWhere: ${location}\n${manageUrl ? `Manage: ${manageUrl}\n` : ""}`;

  // Visitor copy via the staff member's domain provider (first mailbox on that domain with a provider).
  const staffBoxes = await repo.listMailboxesForUser(db, booking.userId);
  const fromBox = staffBoxes[0];
  if (fromBox) {
    await sendSystemEmail(db, env, {
      fromMailbox: fromBox, to: booking.visitorEmail, subject, html, text,
    });
    // Inbox notice for the staff member.
    await insertInboxNotice(db, {
      mailboxId: fromBox.id,
      fromName: appName,
      fromAddress: `bookings@${fromBox.address.split("@")[1]}`,
      subject: `${kind === "cancellation" ? "Cancelled" : "New booking"}: ${event.title} — ${booking.visitorName}`,
      text: `${booking.visitorName} (${booking.visitorEmail})\n${event.title}\nWhen: ${fmtTime(booking.startAt, booking.visitorTz)}\nStatus: ${booking.status}`,
    });
  }
  void ics; // .ics is attached by the send pipeline for API-created mail; visitor downloads it from the manage page.
}

async function fireWebhooksSafe(db: SqlDb, env: MailSuiteEnv, booking: BookingRow, event: EventTypeRow) {
  const { fireWebhooks } = await import("./mail-service");
  await fireWebhooks(db, env, "booking.created", {
    bookingId: booking.id, eventType: event.title, visitorEmail: booking.visitorEmail,
    startAt: booking.startAt, endAt: booking.endAt,
  }).catch(() => undefined);
}

export function escapeHtml(v: string): string {
  return v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export { buildICS, googleCalendarUrl };
