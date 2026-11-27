import { apiError, json, readJson, requireApiUser, withDb } from "@/lib/api";
import * as repo from "@/lib/repository";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db);
    const mailboxId = new URL(req.url).searchParams.get("mailboxId");
    if (!mailboxId) return apiError("mailboxId required");
    if (!(await repo.userMailboxAccess(db, user.id, mailboxId))) return apiError("Mailbox access denied", 403);
    const labels = await repo.listLabels(db, mailboxId);
    const counts = await Promise.all(labels.map(async (l) => ({
      ...l,
      count: (await db.first<{ c: number }>("SELECT COUNT(*) AS c FROM message_labels WHERE label_id = ?", l.id))?.c ?? 0,
    })));
    return json({ labels: counts });
  });
}

export async function POST(req: Request) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db);
    const body = await readJson<{ mailboxId: string; name: string; colour?: string }>(req);
    if (!(await repo.userMailboxAccess(db, user.id, body.mailboxId))) return apiError("Mailbox access denied", 403);
    if (!body.name?.trim()) return apiError("Label name required");
    const id = await repo.createLabel(db, body.mailboxId, body.name.trim(), body.colour ?? "#64748b");
    return json({ label: { id, name: body.name.trim(), colour: body.colour ?? "#64748b" } });
  });
}

export async function DELETE(req: Request) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db);
    const id = new URL(req.url).searchParams.get("id");
    if (!id) return apiError("id required");
    const label = await db.first<{ mailbox_id: string }>("SELECT mailbox_id FROM labels WHERE id = ?", id);
    if (!label || !(await repo.userMailboxAccess(db, user.id, label.mailbox_id))) return apiError("Not found", 404);
    await db.run("DELETE FROM message_labels WHERE label_id = ?", id);
    await db.run("DELETE FROM labels WHERE id = ?", id);
    return json({ ok: true });
  });
}
