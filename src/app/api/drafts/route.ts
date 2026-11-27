import { apiError, json, readJson, requireApiUser, withDb } from "@/lib/api";
import * as repo from "@/lib/repository";
import { randomId } from "@/lib/crypto";
import { normalizeSubject } from "@/lib/email/threading";

export const dynamic = "force-dynamic";

/** Create a draft (compose autosave creates one, then PATCHes /api/messages/[id]). */
export async function POST(req: Request) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db);
    const body = await readJson<{ mailboxId: string; subject?: string; inReplyToMessageId?: string }>(req);
    if (!(await repo.userMailboxAccess(db, user.id, body.mailboxId))) return apiError("Mailbox access denied", 403);
    const mailbox = await repo.getMailbox(db, body.mailboxId);
    if (!mailbox) return apiError("Mailbox not found", 404);
    let threadId: string | null = null;
    let inReplyTo: string | null = null;
    let references: string[] = [];
    if (body.inReplyToMessageId) {
      const parent = await repo.getMessage(db, body.inReplyToMessageId);
      if (parent) {
        threadId = parent.threadId;
        inReplyTo = parent.messageIdHdr;
        references = [...parent.references, ...(parent.messageIdHdr ? [parent.messageIdHdr] : [])];
      }
    }
    if (!threadId) threadId = await repo.createThread(db, mailbox.id, normalizeSubject(body.subject ?? ""), body.subject ?? null);
    const id = randomId();
    const domain = await repo.getDomain(db, mailbox.domainId);
    const draft = await repo.insertMessage(db, {
      id, mailboxId: mailbox.id, threadId, folder: "drafts", direction: "out",
      messageIdHdr: `<${id}@${domain?.domain ?? "localhost"}>`, inReplyTo, references,
      fromName: mailbox.displayName, fromAddress: mailbox.address,
      to: [], cc: [], bcc: [], subject: body.subject ?? null, snippet: null,
      bodyText: null, bodyHtml: null, hasAttachments: false, isStarred: false, isRead: true,
      spamScore: 0, sizeBytes: 0, r2RawKey: null, deliveryStatus: null, sendStatus: null,
      sendError: null, receivedAt: Date.now(),
    });
    return json({ draft });
  });
}
