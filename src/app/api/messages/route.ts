import { apiError, json, requireApiUser, withDb } from "@/lib/api";
import * as repo from "@/lib/repository";
import { b, n, parseJson, s, sn, type Row } from "@/lib/db";

export const dynamic = "force-dynamic";

function mapMessage(r: Row): repo.MessageRow {
  return {
    id: s(r.id), mailboxId: s(r.mailbox_id), threadId: s(r.thread_id), folder: s(r.folder),
    direction: s(r.direction), messageIdHdr: sn(r.message_id_hdr), inReplyTo: sn(r.in_reply_to),
    references: parseJson<string[]>(r.references_json, []),
    fromName: sn(r.from_name), fromAddress: s(r.from_address),
    to: parseJson(r.to_json, []), cc: parseJson(r.cc_json, []), bcc: parseJson(r.bcc_json, []),
    subject: sn(r.subject), snippet: sn(r.snippet), bodyText: sn(r.body_text), bodyHtml: sn(r.body_html),
    hasAttachments: b(r.has_attachments), isStarred: b(r.is_starred), isRead: b(r.is_read),
    spamScore: n(r.spam_score), sizeBytes: n(r.size_bytes), r2RawKey: sn(r.r2_raw_key),
    deliveryStatus: sn(r.delivery_status), sendStatus: sn(r.send_status), sendError: sn(r.send_error),
    receivedAt: n(r.received_at),
  };
}

/** Messages of one thread (chronological), optionally marking them read. */
export async function GET(req: Request) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db, req);
    const url = new URL(req.url);
    const mailboxId = url.searchParams.get("mailboxId");
    const threadId = url.searchParams.get("threadId");
    if (!mailboxId || !threadId) return apiError("mailboxId and threadId required");
    if (!(await repo.userMailboxAccess(db, user.id, mailboxId))) return apiError("Mailbox access denied", 403);
    const rows = await db.all(
      "SELECT * FROM messages WHERE thread_id = ? AND mailbox_id = ? ORDER BY received_at ASC LIMIT 500",
      threadId, mailboxId,
    );
    const messages = rows.map(mapMessage);
    const withAtt = [];
    for (const m of messages) {
      const attachments = await db.all(
        "SELECT id, filename, content_type, size_bytes FROM attachments WHERE message_id = ?", m.id,
      );
      withAtt.push({ ...m, attachments });
    }
    if (url.searchParams.get("markRead") === "1") {
      for (const m of messages) {
        if (!m.isRead && m.direction === "in") await repo.updateMessage(db, m.id, { isRead: true });
      }
    }
    return json({ messages: withAtt });
  });
}
