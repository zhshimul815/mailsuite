import { apiError, json, readJson, requireApiUser, withDb } from "@/lib/api";
import { cancelBooking, getBookingById, getEventTypeById, listBookingsForStaff } from "@/lib/booking-service";

export const dynamic = "force-dynamic";

/** Staff booking list (also feeds the calendar). */
export async function GET(req: Request) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db);
    const from = new URL(req.url).searchParams.get("from");
    const bookings = await listBookingsForStaff(db, user.id, from ? Number(from) : undefined);
    return json({ bookings });
  });
}

export async function PATCH(req: Request) {
  return withDb(async ({ db, env }) => {
    const user = await requireApiUser(db);
    const body = await readJson<{ id: string; action: "cancel" | "confirm" }>(req);
    const booking = await getBookingById(db, body.id);
    if (!booking || booking.userId !== user.id) return apiError("Booking not found", 404);
    if (body.action === "cancel") {
      await cancelBooking(db, env, booking);
      return json({ ok: true, status: "cancelled" });
    }
    if (body.action === "confirm") {
      await db.run("UPDATE bookings SET status = 'confirmed' WHERE id = ?", body.id);
      return json({ ok: true, status: "confirmed" });
    }
    return apiError("Unknown action");
  });
}

/** ICS download for a booking (staff). */
export async function POST(req: Request) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db);
    const body = await readJson<{ id: string }>(req);
    const booking = await getBookingById(db, body.id);
    if (!booking || booking.userId !== user.id) return apiError("Booking not found", 404);
    const event = await getEventTypeById(db, booking.eventTypeId);
    if (!event) return apiError("Event type missing", 404);
    const { buildICS } = await import("@/lib/booking/ics");
    const ics = buildICS({
      uid: `${booking.id}@mailsuite`, title: event.title,
      description: `${event.title} with ${booking.visitorName}`,
      location: event.locationValue ?? event.locationType,
      startAt: booking.startAt, endAt: booking.endAt,
      organizerEmail: user.email, attendeeEmail: booking.visitorEmail,
      method: "REQUEST", sequence: 0,
    });
    return new Response(ics, {
      headers: { "Content-Type": "text/calendar", "Content-Disposition": `attachment; filename="booking-${booking.id}.ics"` },
    });
  });
}
