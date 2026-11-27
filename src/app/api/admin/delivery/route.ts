import { json, requireApiAdmin, withDb } from "@/lib/api";
import * as repo from "@/lib/repository";
import { n, s, sn } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Recent delivery events + suppressions for the delivery report page. */
export async function GET(req: Request) {
  return withDb(async ({ db }) => {
    await requireApiAdmin(db, req);
    const rows = await db.all(
      "SELECT id, event_type, recipient, detail, provider_message_id, at FROM delivery_events ORDER BY at DESC LIMIT 100",
    );
    const events = rows.map((r) => ({
      id: s(r.id), type: s(r.event_type), recipient: sn(r.recipient), reason: sn(r.detail),
      provider_message_id: sn(r.provider_message_id), created_at: n(r.at),
    }));
    const suppressions = (await repo.listSuppressions(db)).map((r) => ({
      id: s(r.id), email: s(r.address), reason: s(r.reason), created_at: n(r.created_at),
    }));
    return json({ events, suppressions });
  });
}
