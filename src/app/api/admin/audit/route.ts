import { json, requireApiAdmin, withDb } from "@/lib/api";
import { n, s, sn } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withDb(async ({ db }) => {
    await requireApiAdmin(db, req);
    const limit = Math.min(200, Number(new URL(req.url).searchParams.get("limit") ?? 100));
    const rows = await db.all(
      `SELECT a.id, a.action, a.target_type, a.target_id, a.meta, a.at, u.email AS user_email
       FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
       ORDER BY a.at DESC LIMIT ?`, limit,
    );
    return json({
      entries: rows.map((r) => ({
        id: s(r.id), action: s(r.action), target_type: sn(r.target_type), target_id: sn(r.target_id),
        meta: sn(r.meta), user_email: sn(r.user_email), created_at: n(r.at),
      })),
    });
  });
}
