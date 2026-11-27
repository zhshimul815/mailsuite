import { apiError, json, readJson, withDb } from "@/lib/api";
import {
  cancelBooking, computeSlots, createBooking, getBookingByManageToken, getEventTypeById, SlotTakenError,
} from "@/lib/booking-service";

export const dynamic = "force-dynamic";

/** Visitor manage link: view / cancel / reschedule a booking by signed token. */
export async function GET(req: Request) {
  return withDb(async ({ db, env }) => {
    const token = new URL(req.url).searchParams.get("token");
    if (!token) return apiError("token required");
    const booking = await getBookingByManageToken(db, env, token);
    if (!booking) return apiError("This booking link is invalid", 404);
    const event = await getEventTypeById(db, booking.eventTypeId);
    const { getUserById } = await import("@/lib/repository");
    const host = await getUserById(db, booking.userId);
    return json({ booking, event, host: host ? { username: host.username, name: host.name } : null });
  });
}

export async function POST(req: Request) {
  return withDb(async ({ db, env }) => {
    const body = await readJson<{ token: string; action: "cancel" | "reschedule"; startAt?: number }>(req);
    const booking = await getBookingByManageToken(db, env, body.token);
    if (!booking) return apiError("This booking link is invalid", 404);
    if (booking.status !== "confirmed") return apiError("This booking is no longer active", 409);
    if (body.action === "cancel") {
      await cancelBooking(db, env, booking);
      return json({ ok: true, status: "cancelled" });
    }
    if (body.action === "reschedule") {
      if (!body.startAt) return apiError("startAt required");
      const event = await getEventTypeById(db, booking.eventTypeId);
      if (!event) return apiError("Event type missing", 404);
      const { slots } = await computeSlots(db, event, body.startAt - 3 * 24 * 3600 * 1000);
      if (!slots.some((s) => s.startAt === body.startAt)) {
        return apiError("That time is no longer available.", 409);
      }
      await cancelBooking(db, env, booking);
      try {
        const next = await createBooking(db, env, {
          event, startAt: body.startAt, visitorName: booking.visitorName,
          visitorEmail: booking.visitorEmail, visitorTz: booking.visitorTz,
          answers: booking.answers, notes: booking.notes ?? undefined,
        });
        return json({ ok: true, booking: { id: next.id, startAt: next.startAt, endAt: next.endAt } });
      } catch (e) {
        if (e instanceof SlotTakenError) return apiError(e.message, 409);
        throw e;
      }
    }
    return apiError("Unknown action");
  });
}
