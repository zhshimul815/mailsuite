import { apiError, json, readJson, requireApiUser, withDb } from "@/lib/api";
import * as repo from "@/lib/repository";
import { sanitizeHtml } from "@/lib/email/sanitize";

export const dynamic = "force-dynamic";

/** Profile updates: own name/username, own mailbox signatures. */
export async function PATCH(req: Request) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db, req);
    const body = await readJson<{ name?: string; username?: string | null; mailboxId?: string; signatureHtml?: string }>(req);
    if (body.mailboxId) {
      if (!(await repo.userMailboxAccess(db, user.id, body.mailboxId))) return apiError("Mailbox access denied", 403);
      await db.run("UPDATE mailboxes SET signature_html = ? WHERE id = ?",
        body.signatureHtml ? sanitizeHtml(body.signatureHtml) : null, body.mailboxId);
      return json({ ok: true });
    }
    if (body.username !== undefined) {
      if (body.username === null || body.username === "") {
        await repo.updateUser(db, user.id, { username: null });
      } else {
        const clean = body.username.trim().toLowerCase();
        if (!/^[a-z0-9][a-z0-9-]{1,38}$/.test(clean)) {
          return apiError("Username: 2–39 chars, lowercase letters, numbers, dashes");
        }
        const existing = await repo.getUserByUsername(db, clean);
        if (existing && existing.id !== user.id) return apiError("That username is taken", 409);
        await repo.updateUser(db, user.id, { username: clean });
      }
    }
    if (body.name) await repo.updateUser(db, user.id, { name: body.name.trim() });
    return json({ ok: true });
  });
}
