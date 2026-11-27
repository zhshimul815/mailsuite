import { json, readJson, requireApiUser, withDb } from "@/lib/api";
import * as repo from "@/lib/repository";

export const dynamic = "force-dynamic";

/** Thread presence heartbeat + read (PLAN §7.4): who is viewing this thread now. */
export async function POST(req: Request) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db, req);
    const body = await readJson<{ threadId: string }>(req);
    const now = Date.now();
    await db.run(
      `INSERT INTO thread_presence (thread_id, user_id, state, heartbeat_at) VALUES (?, ?, 'viewing', ?)
       ON CONFLICT(thread_id, user_id) DO UPDATE SET heartbeat_at = excluded.heartbeat_at, state = 'viewing'`,
      body.threadId, user.id, now,
    );
    const rows = await db.all<{ user_id: string }>(
      "SELECT user_id FROM thread_presence WHERE thread_id = ? AND heartbeat_at > ?", body.threadId, now - 60_000,
    );
    const users = await repo.listUsers(db);
    const names = new Map(users.map((u) => [u.id, u.name ?? u.email]));
    return json({
      viewers: rows.map((v) => ({ userId: v.user_id, name: names.get(v.user_id) ?? "Teammate", self: v.user_id === user.id })),
    });
  });
}
