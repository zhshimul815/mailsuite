import { apiError, json, readJson, requireApiUser, withDb } from "@/lib/api";
import * as repo from "@/lib/repository";
import { randomId } from "@/lib/crypto";
import { getSettings } from "@/lib/settings";
import { normalizeSubject } from "@/lib/email/threading";
import { sendOutboundMessage } from "@/lib/mail-service";

export const dynamic = "force-dynamic";

interface SendBody {
  mailboxId: string;
  draftId?: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  html?: string;
  text?: string;
  inReplyToMessageId?: string;
  attachments?: { filename: string; contentType: string; contentBase64: string }[];
}

const addr = (list?: string[]) => (list ?? []).map((a) => ({ address: a.trim().toLowerCase() })).filter((a) => a.address);

/**
 * Compose → send (PLAN §5.7). Creates the outbox message, stores attachments
 * in R2, and hands off to the outbound queue. The undo-send window is honoured
 * client-side (the UI delays this call); the server sends immediately once
 * called so behaviour is identical for API clients.
 */
export async function POST(req: Request) {
  return withDb(async ({ db, env }) => {
    const user = await requireApiUser(db);
    const body = await readJson<SendBody>(req);
    if (!body.mailboxId || !body.to?.length) return apiError("Mailbox and at least one recipient are required");
    if (!(await repo.userMailboxAccess(db, user.id, body.mailboxId))) return apiError("Mailbox access denied", 403);
    const mailbox = await repo.getMailbox(db, body.mailboxId);
    if (!mailbox) return apiError("Mailbox not found", 404);
    const domain = await repo.getDomain(db, mailbox.domainId);
    if (!domain) return apiError("Domain missing", 500);

    // Threading: reply to an existing message when inReplyToMessageId is set.
    let threadId: string | null = null;
    let inReplyToHdr: string | null = null;
    let references: string[] = [];
    if (body.inReplyToMessageId) {
      const parent = await repo.getMessage(db, body.inReplyToMessageId);
      if (parent) {
        threadId = parent.threadId;
        inReplyToHdr = parent.messageIdHdr;
        references = [...parent.references, ...(parent.messageIdHdr ? [parent.messageIdHdr] : [])];
      }
    }
    if (!threadId) {
      threadId = await repo.createThread(db, mailbox.id, normalizeSubject(body.subject ?? ""), body.subject ?? null);
    }

    const messageId = body.draftId ?? randomId();
    const messageIdHdr = `<${messageId}@${domain.domain}>`;
    const now = Date.now();

    if (body.draftId) {
      const draft = await repo.getMessage(db, body.draftId);
      if (!draft || draft.mailboxId !== mailbox.id) return apiError("Draft not found", 404);
      await repo.updateMessage(db, body.draftId, {
        folder: "outbox", subject: body.subject, bodyHtml: body.html ?? null, bodyText: body.text ?? null,
        toJson: JSON.stringify(addr(body.to)), sendStatus: "queued",
      });
      await db.run("UPDATE messages SET cc_json = ?, bcc_json = ? WHERE id = ?",
        JSON.stringify(addr(body.cc)), JSON.stringify(addr(body.bcc)), body.draftId);
      // Replace draft attachments.
      await db.run("DELETE FROM attachments WHERE message_id = ?", body.draftId);
    } else {
      await repo.insertMessage(db, {
        id: messageId, mailboxId: mailbox.id, threadId, folder: "outbox", direction: "out",
        messageIdHdr, inReplyTo: inReplyToHdr, references,
        fromName: mailbox.displayName, fromAddress: mailbox.address,
        to: addr(body.to), cc: addr(body.cc), bcc: addr(body.bcc),
        subject: body.subject ?? null,
        snippet: (body.text ?? "").slice(0, 180) || null,
        bodyText: body.text ?? null, bodyHtml: body.html ?? null,
        hasAttachments: (body.attachments?.length ?? 0) > 0,
        isStarred: false, isRead: true, spamScore: 0,
        sizeBytes: (body.text?.length ?? 0) + (body.html?.length ?? 0),
        r2RawKey: null, deliveryStatus: null, sendStatus: "queued", sendError: null,
        receivedAt: now,
      });
    }

    if (env.FILES && body.attachments?.length) {
      for (let i = 0; i < body.attachments.length; i++) {
        const att = body.attachments[i];
        const bytes = Uint8Array.from(atob(att.contentBase64), (c) => c.charCodeAt(0));
        const key = `att/${messageId}/${i}-${att.filename.replace(/[^\w.\-]+/g, "_").slice(0, 120)}`;
        await env.FILES.put(key, bytes, { httpMetadata: { contentType: att.contentType } });
        await db.run(
          "INSERT INTO attachments (id, message_id, filename, content_type, size_bytes, r2_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
          randomId(), messageId, att.filename, att.contentType, bytes.byteLength, key, now,
        );
      }
    }

    const settings = await getSettings(db);
    void settings;
    if (env.OUTBOUND_QUEUE) {
      await env.OUTBOUND_QUEUE.send({ kind: "outbound", messageId });
    } else {
      // No queue binding (local dev): send inline.
      await sendOutboundMessage(db, env, messageId).catch(() => undefined);
    }
    const sent = await repo.getMessage(db, messageId);
    return json({ ok: true, message: sent });
  });
}
