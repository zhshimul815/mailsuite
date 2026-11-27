import { json, requireApiUser, withDb } from "@/lib/api";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db, req);
    const settings = await getSettings(db);
    // Non-sensitive app preferences the mailbox UI needs for every role
    // (the full settings object stays admin-only at /api/admin/settings).
    return json({ user, undoSendSeconds: settings.undoSendSeconds });
  });
}
