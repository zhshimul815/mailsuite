import type { MailSuiteEnv } from "./bindings";
import { getDb, type SqlDb } from "./db";
import { processInbound, sendOutboundMessage, deliverDueWebhooks, type InboundJob } from "./mail-service";
import { getSettings } from "./settings";

export type QueueJob =
  | { kind: "inbound"; job: InboundJob }
  | { kind: "outbound"; messageId: string }
  | { kind: "webhook" }
  | { kind: "reminder"; bookingId: string; offset: string };

export async function handleQueueBatch(
  env: MailSuiteEnv,
  messages: { body: QueueJob; ack(): void; retry(): void }[],
): Promise<void> {
  const db = await getDb(env);
  for (const message of messages) {
    try {
      await handleJob(db, env, message.body);
      message.ack();
    } catch (e) {
      await db.run(
        "INSERT INTO failed_jobs (id, queue, payload, error, attempts, created_at) VALUES (?, 'queue', ?, ?, 1, ?)",
        crypto.randomUUID(), JSON.stringify(message.body).slice(0, 4000),
        e instanceof Error ? e.message.slice(0, 500) : String(e), Date.now(),
      ).catch(() => undefined);
      message.retry();
    }
  }
}

async function handleJob(db: SqlDb, env: MailSuiteEnv, job: QueueJob): Promise<void> {
  switch (job.kind) {
    case "inbound":
      await processInbound(db, env, job.job);
      return;
    case "outbound":
      await sendOutboundMessage(db, env, job.messageId);
      return;
    case "webhook":
      await deliverDueWebhooks(db, env);
      return;
    case "reminder": {
      const { sendReminder } = await import("./reminders");
      await sendReminder(db, env, job.bookingId, job.offset);
      return;
    }
  }
}

/** Cron entry: reminder scheduling, purges, rollups, webhook retries. */
export async function runCron(env: MailSuiteEnv, cron: string): Promise<void> {
  const db = await getDb(env);
  const settings = await getSettings(db);
  const now = Date.now();

  // Every run: enqueue booking reminders due in the next 20 minutes for the 24h/1h offsets.
  for (const [offset, ms] of [["24h", 24 * 3600 * 1000], ["1h", 3600 * 1000]] as const) {
    const due = await db.all<{ id: string; reminders_sent: string }>(
      `SELECT id, reminders_sent FROM bookings WHERE status = 'confirmed'
         AND start_at BETWEEN ? AND ?`,
      now + ms - 10 * 60 * 1000, now + ms + 10 * 60 * 1000,
    );
    for (const b of due) {
      let sent: string[] = [];
      try { sent = JSON.parse(b.reminders_sent) as string[]; } catch { /* ignore */ }
      if (sent.includes(offset)) continue;
      if (env.REMINDERS_QUEUE) {
        await env.REMINDERS_QUEUE.send({ kind: "reminder", bookingId: b.id, offset });
      } else {
        const { sendReminder } = await import("./reminders");
        await sendReminder(db, env, b.id, offset);
      }
    }
  }

  await deliverDueWebhooks(db, env).catch(() => undefined);
  await db.run("DELETE FROM thread_presence WHERE heartbeat_at < ?", now - 90_000);

  if (cron === "0 3 * * *") {
    const trashCutoff = now - settings.trashPurgeDays * 24 * 3600 * 1000;
    const spamCutoff = now - settings.spamPurgeDays * 24 * 3600 * 1000;
    const draftCutoff = now - settings.draftCleanupDays * 24 * 3600 * 1000;
    const old = await db.all<{ id: string }>(
      `SELECT id FROM messages WHERE (folder = 'trash' AND received_at < ?)
          OR (folder = 'spam' AND received_at < ?) OR (folder = 'drafts' AND received_at < ?) LIMIT 1000`,
      trashCutoff, spamCutoff, draftCutoff,
    );
    const { deleteMessage } = await import("./repository");
    for (const row of old) await deleteMessage(db, row.id);
    await db.run("DELETE FROM otp_codes WHERE expires_at < ?", now);
    await db.run("DELETE FROM magic_tokens WHERE expires_at < ?", now);
    await db.run("DELETE FROM sessions WHERE expires_at < ?", now);
    await db.run("DELETE FROM invites WHERE expires_at < ? AND accepted_at IS NULL", now);
  }
}
