import type { MailSuiteEnv } from "./bindings";
import type { SqlDb } from "./db";
import { getBookingById, getEventTypeById, sendBookingEmails } from "./booking-service";
import * as repo from "./repository";

/** Send a booking reminder (24h / 1h) and record it on the booking row. */
export async function sendReminder(db: SqlDb, env: MailSuiteEnv, bookingId: string, offset: string): Promise<void> {
  const booking = await getBookingById(db, bookingId);
  if (!booking || booking.status !== "confirmed") return;
  if (booking.remindersSent.includes(offset)) return;
  const event = await getEventTypeById(db, booking.eventTypeId);
  if (!event) return;
  const staff = await repo.getUserById(db, booking.userId);
  void staff;
  await sendBookingEmails(db, env, booking, event, null, "reminder");
  const sent = [...booking.remindersSent, offset];
  await db.run("UPDATE bookings SET reminders_sent = ? WHERE id = ?", JSON.stringify(sent), bookingId);
}
