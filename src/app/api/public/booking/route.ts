import { apiError, json, readJson, withDb } from "@/lib/api";
import * as repo from "@/lib/repository";
import {
  computeSlots, createBooking, getBookingByManageToken, getEventType, listEventTypes, SlotTakenError,
} from "@/lib/booking-service";

export const dynamic = "force-dynamic";

/** Public: a user's public event types. GET /api/public/booking?username= */
export async function GET(req: Request) {
  return withDb(async ({ db }) => {
    const url = new URL(req.url);
    const username = url.searchParams.get("username");
    const slug = url.searchParams.get("slug");
    const week = url.searchParams.get("week");
    if (!username) return apiError("username required");
    const user = await repo.getUserByUsername(db, username);
    if (!user || user.status !== "active") return apiError("Booking page not found", 404);
    if (!slug) {
      const types = await listEventTypes(db, user.id, true);
      return json({ user: { name: user.name, username: user.username }, eventTypes: types });
    }
    const event = await getEventType(db, user.id, slug);
    if (!event || !event.isPublic) return apiError("Event type not found", 404);
    if (week) {
      const { slots, timezone } = await computeSlots(db, event, Number(week));
      return json({ event, slots, hostTimeZone: timezone });
    }
    return json({ event });
  });
}

/** Public: create a booking. POST {username, slug, startAt, name, email, tz, answers, notes} */
export async function POST(req: Request) {
  return withDb(async ({ db, env }) => {
    const body = await readJson<{
      username: string; slug: string; startAt: number; name: string; email: string;
      tz?: string; answers?: Record<string, string>; notes?: string;
    }>(req);
    const user = await repo.getUserByUsername(db, body.username);
    if (!user) return apiError("Booking page not found", 404);
    const event = await getEventType(db, user.id, body.slug);
    if (!event || !event.isPublic) return apiError("Event type not found", 404);
    if (!body.name?.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email ?? "")) {
      return apiError("Your name and a valid email are required");
    }
    // Validate the slot is still offered.
    const weekStart = body.startAt - 3 * 24 * 3600 * 1000; // window must contain startAt
    const { slots } = await computeSlots(db, event, weekStart);
    const offered = slots.some((s) => s.startAt === body.startAt);
    if (!offered) return apiError("That time is no longer available. Pick another slot.", 409);
    try {
      const booking = await createBooking(db, env, {
        event, startAt: body.startAt, visitorName: body.name.trim(),
        visitorEmail: body.email, visitorTz: body.tz || "UTC",
        answers: body.answers, notes: body.notes,
      });
      return json({ ok: true, booking: { id: booking.id, startAt: booking.startAt, endAt: booking.endAt }, manageUrl: `/book/manage/${booking.manageToken}` });
    } catch (e) {
      if (e instanceof SlotTakenError) return apiError(e.message, 409);
      throw e;
    }
  });
}
