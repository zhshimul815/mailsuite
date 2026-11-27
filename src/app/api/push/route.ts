import { json, readJson, requireApiUser, withDb } from "@/lib/api";
import { getSettings } from "@/lib/settings";
import { ensureVapidKeys } from "@/lib/mail-service";
import { randomId } from "@/lib/crypto";

export const dynamic = "force-dynamic";

export async function GET() {
  return withDb(async ({ db, env }) => {
    await requireApiUser(db);
    const settings = await getSettings(db);
    const vapid = settings.features.webPush ? await ensureVapidKeys(db, env) : null;
    return json({ publicKey: vapid?.publicKey ?? null });
  });
}

export async function POST(req: Request) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db);
    const body = await readJson<{ endpoint: string; keys: { p256dh: string; auth: string } }>(req);
    await db.run("DELETE FROM push_subscriptions WHERE endpoint = ?", body.endpoint);
    await db.run(
      "INSERT INTO push_subscriptions (id, user_id, endpoint, keys_json, created_at) VALUES (?, ?, ?, ?, ?)",
      randomId(), user.id, body.endpoint, JSON.stringify(body.keys), Date.now(),
    );
    return json({ ok: true });
  });
}

export async function DELETE(req: Request) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db);
    const endpoint = new URL(req.url).searchParams.get("endpoint");
    if (endpoint) await db.run("DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?", endpoint, user.id);
    return json({ ok: true });
  });
}
