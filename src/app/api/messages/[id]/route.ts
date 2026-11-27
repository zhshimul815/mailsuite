import { apiError, json, readJson, requireApiUser, withDb } from "@/lib/api";
import * as repo from "@/lib/repository";
import { blockRemoteImages } from "@/lib/email/sanitize";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

async function loadOwnedMessage(db: Parameters<typeof repo.getMessage>[0], userId: string, id: string) {
  const msg = await repo.getMessage(db, id);
  if (!msg) return null;
  if (!(await repo.userMailboxAccess(db, userId, msg.mailboxId))) return null;
  return msg;
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db);
    const { id } = await params;
    const msg = await loadOwnedMessage(db, user.id, id);
    if (!msg) return apiError("Message not found", 404);
    const attachments = await db.all(
      "SELECT id, filename, content_type, size_bytes FROM attachments WHERE message_id = ?", id,
    );
    const settings = await getSettings(db);
    const blocked = msg.bodyHtml && settings.remoteImagesDefault === "block"
      ? blockRemoteImages(msg.bodyHtml)
      : { html: msg.bodyHtml, blockedCount: 0 };
    return json({ message: { ...msg, bodyHtml: blocked.html, remoteImagesBlocked: blocked.blockedCount, attachments } });
  });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db);
    const { id } = await params;
    const msg = await loadOwnedMessage(db, user.id, id);
    if (!msg) return apiError("Message not found", 404);
    const access = await repo.userMailboxAccess(db, user.id, msg.mailboxId);
    const body = await readJson<{
      folder?: string; isRead?: boolean; isStarred?: boolean; assignedTo?: string | null;
      subject?: string; bodyHtml?: string; bodyText?: string; to?: string;
    }>(req);
    if (access === "read_only" && body.isRead === undefined) {
      return apiError("This mailbox is read-only for you", 403);
    }
    const patch: Parameters<typeof repo.updateMessage>[2] = {};
    if (body.folder) patch.folder = body.folder;
    if (body.isRead !== undefined) patch.isRead = body.isRead;
    if (body.isStarred !== undefined) patch.isStarred = body.isStarred;
    if (body.subject !== undefined) patch.subject = body.subject;
    if (body.bodyHtml !== undefined) patch.bodyHtml = body.bodyHtml;
    if (body.bodyText !== undefined) patch.bodyText = body.bodyText;
    if (body.to !== undefined) {
      patch.toJson = JSON.stringify(
        body.to.split(",").map((x) => x.trim()).filter(Boolean).map((address) => ({ address })),
      );
    }
    await repo.updateMessage(db, id, patch);
    if (body.assignedTo !== undefined) {
      await db.run("UPDATE threads SET assignee_id = ? WHERE id = ?", body.assignedTo, msg.threadId);
    }
    const updated = await repo.getMessage(db, id);
    return json({ message: updated });
  });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db);
    const { id } = await params;
    const msg = await loadOwnedMessage(db, user.id, id);
    if (!msg) return apiError("Message not found", 404);
    if (msg.folder === "trash") {
      await repo.deleteMessage(db, id);
      return json({ ok: true, deleted: true });
    }
    await repo.updateMessage(db, id, { folder: "trash" });
    return json({ ok: true, deleted: false });
  });
}
