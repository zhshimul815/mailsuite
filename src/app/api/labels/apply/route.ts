import { apiError, json, readJson, requireApiUser, withDb } from "@/lib/api";
import * as repo from "@/lib/repository";

export const dynamic = "force-dynamic";

/** Apply/remove a label on a message: POST {messageId, labelId, on} */
export async function POST(req: Request) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db);
    const body = await readJson<{ messageId: string; labelId: string; on: boolean }>(req);
    const msg = await repo.getMessage(db, body.messageId);
    if (!msg || !(await repo.userMailboxAccess(db, user.id, msg.mailboxId))) return apiError("Not found", 404);
    await repo.setMessageLabel(db, body.messageId, body.labelId, body.on);
    return json({ ok: true });
  });
}
