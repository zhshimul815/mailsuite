import type { SqlDb } from "@/lib/db";
import * as repo from "@/lib/repository";
import { randomId } from "@/lib/crypto";
import { insertInboxNotice } from "@/lib/notices";
import type { DeliveryEvent } from "@/lib/email/events";

/**
 * Shared delivery-event application (PLAN §5.7.1): update the message's
 * delivery status, record the event, suppress hard bounces + complaints,
 * and drop a bounce notice into the sender's inbox.
 */
export async function applyDeliveryEvents(db: SqlDb, events: DeliveryEvent[]): Promise<number> {
  let applied = 0;
  for (const ev of events) {
    if (!ev.providerMessageId) continue;
    const recipient = ev.recipients?.[0] ?? null;
    const detail = ev.diagnosticCode ?? ev.detail ?? null;
    const log = await db.first<{ id: string; message_id: string | null }>(
      "SELECT id, message_id FROM send_log WHERE provider_message_id = ? ORDER BY at DESC LIMIT 1",
      ev.providerMessageId,
    );
    const messageId = log?.message_id ?? null;
    await db.run(
      `INSERT INTO delivery_events (id, message_id, provider, provider_message_id, event_type, detail, recipient, at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      randomId(), messageId, ev.provider, ev.providerMessageId, ev.type, detail, recipient, Date.now(),
    );
    if (messageId) {
      await repo.updateMessage(db, messageId, { deliveryStatus: ev.type });
    }
    if (ev.type === "bounced" || ev.type === "complained") {
      const msg = messageId ? await repo.getMessage(db, messageId) : null;
      if (msg && recipient) {
        const mailbox = await repo.getMailbox(db, msg.mailboxId);
        if (mailbox) {
          await repo.addSuppression(db, mailbox.domainId, recipient, ev.type === "bounced" ? "hard_bounce" : "complaint");
        }
      }
      if (msg && ev.type === "bounced") {
        await insertInboxNotice(db, {
          mailboxId: msg.mailboxId,
          fromName: "Mail delivery",
          fromAddress: "mailer-daemon@mailsuite.local",
          subject: `Delivery failed: ${msg.subject ?? "(no subject)"}`,
          text: `Your email to ${recipient ?? "a recipient"} could not be delivered.\nReason: ${detail ?? "hard bounce"}\nThe address has been added to the suppression list for this domain.`,
        }).catch(() => undefined);
      }
    }
    applied++;
  }
  return applied;
}
