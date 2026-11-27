import { randomId } from "./crypto";
import type { SqlDb } from "./db";
import * as repo from "./repository";
import { normalizeSubject } from "./email/threading";

/** Insert an internal notice message into a mailbox inbox (booking events, delivery failures). */
export async function insertInboxNotice(db: SqlDb, input: {
  mailboxId: string;
  fromName: string;
  fromAddress: string;
  subject: string;
  text: string;
}): Promise<void> {
  const subjectNorm = normalizeSubject(input.subject);
  let threadId = await repo.findThreadBySubject(db, input.mailboxId, subjectNorm, Date.now() - 24 * 3600 * 1000);
  if (!threadId) threadId = await repo.createThread(db, input.mailboxId, subjectNorm, input.subject);
  await repo.insertMessage(db, {
    id: randomId(),
    mailboxId: input.mailboxId,
    threadId,
    folder: "inbox",
    direction: "in",
    messageIdHdr: `<notice-${randomId()}@mailsuite.local>`,
    inReplyTo: null,
    references: [],
    fromName: input.fromName,
    fromAddress: input.fromAddress,
    to: [],
    cc: [],
    bcc: [],
    subject: input.subject,
    snippet: input.text.slice(0, 180),
    bodyText: input.text,
    bodyHtml: `<pre style="font-family:inherit;white-space:pre-wrap">${input.text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre>`,
    hasAttachments: false,
    isStarred: false,
    isRead: false,
    spamScore: 0,
    sizeBytes: input.text.length,
    r2RawKey: null,
    deliveryStatus: null,
    sendStatus: null,
    sendError: null,
    receivedAt: Date.now(),
  });
}
