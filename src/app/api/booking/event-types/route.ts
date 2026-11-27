import { apiError, json, readJson, requireApiUser, withDb } from "@/lib/api";
import { randomId } from "@/lib/crypto";
import { n, type SqlDb } from "@/lib/db";
import { getSchedule, listEventTypes, mapEventType } from "@/lib/booking-service";

export const dynamic = "force-dynamic";

export async function GET() {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db);
    const eventTypes = await listEventTypes(db, user.id);
    const schedule = await getSchedule(db, user.id);
    return json({ eventTypes, schedule, username: user.username });
  });
}

export async function POST(req: Request) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db);
    const body = await readJson<{
      title: string; slug?: string; durationMin: number; bufferBefore?: number; bufferAfter?: number;
      minNoticeH?: number; maxPerDay?: number | null; locationType?: string; locationValue?: string;
      description?: string; questions?: { label: string; type: string; required: boolean }[];
      isPublic?: boolean; colour?: string;
    }>(req);
    if (!body.title?.trim() || !body.durationMin) return apiError("Title and duration are required");
    const slug = (body.slug ?? body.title).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
    if (!slug) return apiError("Slug is required");
    const dupe = await db.first("SELECT id FROM event_types WHERE user_id = ? AND slug = ?", user.id, slug);
    if (dupe) return apiError("You already have an event type with this link name", 409);
    const id = randomId();
    await db.run(
      `INSERT INTO event_types (id, user_id, title, slug, duration_min, buffer_before, buffer_after,
         min_notice_h, max_per_day, location_type, location_value, description, questions, is_public, colour, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, user.id, body.title.trim(), slug, body.durationMin, body.bufferBefore ?? 0, body.bufferAfter ?? 0,
      body.minNoticeH ?? 4, body.maxPerDay ?? null, body.locationType ?? "video_link", body.locationValue ?? null,
      body.description ?? null, JSON.stringify(body.questions ?? []), body.isPublic === false ? 0 : 1,
      body.colour ?? "#0f766e", Date.now(),
    );
    const row = await db.first("SELECT * FROM event_types WHERE id = ?", id);
    return json({ eventType: mapEventType(row!) });
  });
}

export async function PATCH(req: Request) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db);
    const body = await readJson<Record<string, unknown> & { id: string }>(req);
    const row = await db.first("SELECT * FROM event_types WHERE id = ? AND user_id = ?", body.id, user.id);
    if (!row) return apiError("Event type not found", 404);
    const sets: string[] = [];
    const args: unknown[] = [];
    const map: Record<string, string> = {
      title: "title", durationMin: "duration_min", bufferBefore: "buffer_before", bufferAfter: "buffer_after",
      minNoticeH: "min_notice_h", maxPerDay: "max_per_day", locationType: "location_type",
      locationValue: "location_value", description: "description", colour: "colour",
    };
    for (const [k, col] of Object.entries(map)) {
      if (body[k] !== undefined) { sets.push(`${col} = ?`); args.push(body[k]); }
    }
    if (body.questions !== undefined) { sets.push("questions = ?"); args.push(JSON.stringify(body.questions)); }
    if (body.isPublic !== undefined) { sets.push("is_public = ?"); args.push(body.isPublic ? 1 : 0); }
    if (!sets.length) return apiError("Nothing to update");
    args.push(body.id);
    await db.run(`UPDATE event_types SET ${sets.join(", ")} WHERE id = ?`, ...args);
    const updated = await db.first("SELECT * FROM event_types WHERE id = ?", body.id);
    return json({ eventType: mapEventType(updated!) });
  });
}

export async function DELETE(req: Request) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db);
    const id = new URL(req.url).searchParams.get("id");
    if (!id) return apiError("id required");
    await db.run("DELETE FROM event_types WHERE id = ? AND user_id = ?", id, user.id);
    return json({ ok: true });
  });
}

/** PUT the default availability schedule (rules replace-all + timezone). */
export async function PUT(req: Request) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db);
    const body = await readJson<{
      timezone: string;
      rules: { weekday: number; startMin: number; endMin: number }[];
      overrides?: { date: string; kind: "off" | "custom"; startMin?: number; endMin?: number }[];
    }>(req);
    if (!body.timezone || !Array.isArray(body.rules)) return apiError("timezone and rules required");
    await saveSchedule(db, user.id, body);
    return json({ schedule: await getSchedule(db, user.id) });
  });
}

async function saveSchedule(db: SqlDb, userId: string, body: {
  timezone: string;
  rules: { weekday: number; startMin: number; endMin: number }[];
  overrides?: { date: string; kind: "off" | "custom"; startMin?: number; endMin?: number }[];
}) {
  let schedule = await db.first<{ id: string }>(
    "SELECT id FROM availability_schedules WHERE user_id = ? AND is_default = 1", userId,
  );
  if (!schedule) {
    const id = randomId();
    await db.run(
      "INSERT INTO availability_schedules (id, user_id, name, timezone, is_default, created_at) VALUES (?, ?, 'Working hours', ?, 1, ?)",
      id, userId, body.timezone, Date.now(),
    );
    schedule = { id };
  } else {
    await db.run("UPDATE availability_schedules SET timezone = ? WHERE id = ?", body.timezone, schedule.id);
  }
  await db.run("DELETE FROM availability_rules WHERE schedule_id = ?", schedule.id);
  for (const r of body.rules) {
    if (r.endMin <= r.startMin) continue;
    await db.run(
      "INSERT INTO availability_rules (id, schedule_id, weekday, start_min, end_min) VALUES (?, ?, ?, ?, ?)",
      randomId(), schedule.id, n(r.weekday), n(r.startMin), n(r.endMin),
    );
  }
  if (body.overrides) {
    await db.run("DELETE FROM availability_overrides WHERE schedule_id = ?", schedule.id);
    for (const o of body.overrides) {
      await db.run(
        "INSERT INTO availability_overrides (id, schedule_id, date, kind, start_min, end_min) VALUES (?, ?, ?, ?, ?, ?)",
        randomId(), schedule.id, o.date, o.kind, o.startMin ?? null, o.endMin ?? null,
      );
    }
  }
}
