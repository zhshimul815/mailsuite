import { apiError, json, requireApiUser, withDb } from "@/lib/api";
import * as repo from "@/lib/repository";
import { n, parseJson, s, sn } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Thread list for a mailbox + folder (or label:<id>, or "starred").
 * Folder membership is derived from the thread's latest message so a thread
 * shows where its newest mail lives; counts come from the threads table.
 */
export async function GET(req: Request) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db, req);
    const url = new URL(req.url);
    const mailboxId = url.searchParams.get("mailboxId");
    const folder = url.searchParams.get("folder") ?? "inbox";
    const cursor = url.searchParams.get("cursor");
    if (!mailboxId) return apiError("mailboxId required");
    if (!(await repo.userMailboxAccess(db, user.id, mailboxId))) return apiError("Mailbox access denied", 403);

    const where: string[] = ["t.mailbox_id = ?"];
    const params: unknown[] = [mailboxId];
    if (folder.startsWith("label:")) {
      where.push(`EXISTS (SELECT 1 FROM messages m JOIN message_labels ml ON ml.message_id = m.id
        WHERE m.thread_id = t.id AND ml.label_id = ?)`);
      params.push(folder.slice("label:".length));
    } else if (folder === "starred") {
      where.push("EXISTS (SELECT 1 FROM messages m WHERE m.thread_id = t.id AND m.is_starred = 1 AND m.folder NOT IN ('trash', 'spam'))");
    } else {
      where.push(`EXISTS (SELECT 1 FROM messages m WHERE m.thread_id = t.id AND m.folder = ?
        AND m.received_at = (SELECT MAX(m2.received_at) FROM messages m2 WHERE m2.thread_id = t.id))`);
      params.push(folder);
    }
    if (cursor) {
      where.push("t.last_message_at < ?");
      params.push(Number(cursor));
    }
    const rows = await db.all(
      `SELECT t.*, (
         SELECT m.from_name FROM messages m WHERE m.thread_id = t.id ORDER BY m.received_at DESC LIMIT 1
       ) AS last_from_name, (
         SELECT m.from_address FROM messages m WHERE m.thread_id = t.id ORDER BY m.received_at DESC LIMIT 1
       ) AS last_from_address, (
         SELECT m.snippet FROM messages m WHERE m.thread_id = t.id ORDER BY m.received_at DESC LIMIT 1
       ) AS last_snippet, (
         SELECT m.has_attachments FROM messages m WHERE m.thread_id = t.id ORDER BY m.received_at DESC LIMIT 1
       ) AS last_has_att, (
         SELECT m.delivery_status FROM messages m WHERE m.thread_id = t.id AND m.direction = 'out' ORDER BY m.received_at DESC LIMIT 1
       ) AS last_delivery, (
         SELECT COUNT(*) FROM messages m WHERE m.thread_id = t.id AND m.is_starred = 1
       ) AS starred_count
       FROM threads t WHERE ${where.join(" AND ")} ORDER BY t.last_message_at DESC LIMIT 51`,
      ...params,
    );
    const threads = [];
    for (const r of rows.slice(0, 50)) {
      const labelRows = await db.all(
        `SELECT DISTINCT l.id, l.name, l.colour FROM labels l
         JOIN message_labels ml ON ml.label_id = l.id
         JOIN messages m ON m.id = ml.message_id
         WHERE m.thread_id = ? LIMIT 5`,
        s(r.id),
      );
      threads.push({
        threadId: s(r.id),
        subject: sn(r.subject),
        snippet: sn(r.last_snippet),
        lastAt: n(r.last_message_at),
        unreadCount: n(r.unread_count),
        messageCount: n(r.message_count),
        isStarred: n(r.starred_count) > 0,
        participants: [sn(r.last_from_name) ?? s(r.last_from_address)],
        hasAttachments: n(r.last_has_att) === 1,
        labels: labelRows.map((l) => ({ id: s(l.id), name: s(l.name), colour: s(l.colour) })),
        assignedTo: sn(r.assignee_id),
        deliveryStatus: sn(r.last_delivery),
      });
    }
    void parseJson;
    return json({
      threads,
      nextCursor: rows.length > 50 ? String(rows[49].last_message_at) : null,
    });
  });
}
