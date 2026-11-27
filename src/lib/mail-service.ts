import { appSecret, type MailSuiteEnv, type R2BucketLike } from "./bindings";
import { decryptValue, randomId } from "./crypto";
import type { SqlDb } from "./db";
import * as repo from "./repository";
import { getSettings } from "./settings";
import { parseMime } from "./email/parse";
import { normalizeSubject, resolveThreadKey, spamScore } from "./email/threading";
import { sanitizeHtml } from "./email/sanitize";
import { getProvider, type CloudflareConfig, type ResendConfig, type SesConfig } from "./email/providers";
import type { OutboundMail } from "./email/types";

export type ProviderConfig = ResendConfig | SesConfig | CloudflareConfig;
import { generateVapidKeys, sendPush, type VapidKeys } from "./webpush";

export interface InboundJob {
  r2Key: string;
  envelopeFrom: string;
  envelopeTo: string;
  receivedAt: number;
}

/* ---------------- inbound ---------------- */

export async function storeRawInbound(
  files: R2BucketLike,
  raw: Uint8Array,
  envelopeTo: string,
): Promise<string> {
  const domain = envelopeTo.split("@")[1] ?? "unknown";
  const ym = new Date().toISOString().slice(0, 7);
  const key = `raw/${domain}/${ym}/${randomId()}.eml`;
  await files.put(key, raw, { httpMetadata: { contentType: "message/rfc822" } });
  return key;
}

export async function processInbound(
  db: SqlDb,
  env: MailSuiteEnv,
  job: InboundJob,
): Promise<{ stored: boolean; reason?: string }> {
  if (!env.FILES) return { stored: false, reason: "R2 binding FILES missing" };
  const obj = await env.FILES.get(job.r2Key);
  if (!obj) return { stored: false, reason: "raw object missing" };
  const raw = new Uint8Array(await new Response(obj.body).arrayBuffer());

  const resolved = await repo.resolveRecipient(db, job.envelopeTo);
  if (!resolved) {
    const domain = await repo.getDomainByName(db, job.envelopeTo.split("@")[1] ?? "");
    await repo.bumpStats(db, { domainId: domain?.id ?? "", direction: "in", count: 1, failures: 1 });
    return { stored: false, reason: "no mailbox for recipient (accepted-then-discarded)" };
  }
  const { mailbox } = resolved;

  const parsed = await parseMime(raw);
  const subjectNorm = normalizeSubject(parsed.subject ?? "");

  // Pre-resolve threading candidates (sync lookup contract of resolveThreadKey).
  const threadByHeader = new Map<string, string>();
  for (const ref of [...parsed.references, parsed.inReplyTo ?? ""]) {
    if (!ref) continue;
    const t = await repo.findThreadByHeaderId(db, mailbox.id, ref);
    if (t) threadByHeader.set(ref, t);
  }
  const resolution = resolveThreadKey({
    references: parsed.references,
    inReplyTo: parsed.inReplyTo,
    subjectNorm,
    mailboxId: mailbox.id,
    lookup: (id) => threadByHeader.get(id) ?? null,
    subjectFallback: () => null, // resolved below (async)
  });
  let threadId = resolution.threadId;
  if (!threadId && subjectNorm) {
    threadId = await repo.findThreadBySubject(db, mailbox.id, subjectNorm, Date.now() - 90 * 24 * 3600 * 1000);
  }
  if (!threadId) threadId = await repo.createThread(db, mailbox.id, subjectNorm, parsed.subject ?? null);

  // Spam + address rules.
  const rules = await repo.listAddressRules(db, mailbox.id);
  const blocklist = rules.filter((r) => r.kind === "block").map((r) => r.address);
  const allowlist = rules.filter((r) => r.kind === "allow").map((r) => r.address);
  const spam = spamScore({
    fromAddress: parsed.fromAddress,
    text: parsed.text ?? "",
    html: parsed.html ?? "",
    blocklist,
    allowlist,
  });
  let folder: string = spam.folder;

  // Attachments → R2.
  const attachmentRows: { filename: string; contentType: string; size: number; key: string }[] = [];
  const messageId = randomId();
  let attachmentBytes = 0;
  for (let i = 0; i < parsed.attachments.length; i++) {
    const att = parsed.attachments[i];
    const safe = att.filename.replace(/[^\w.\-]+/g, "_").slice(0, 120) || `attachment-${i}`;
    const key = `att/${messageId}/${i}-${safe}`;
    await env.FILES.put(key, att.content, { httpMetadata: { contentType: att.contentType } });
    attachmentRows.push({ filename: att.filename, contentType: att.contentType, size: att.size, key });
    attachmentBytes += att.size;
  }

  const cleanHtml = parsed.html ? sanitizeHtml(parsed.html) : null;
  const snippet = (parsed.text ?? "").replace(/\s+/g, " ").trim().slice(0, 180) || null;

  const msg = await repo.insertMessage(db, {
    id: messageId,
    mailboxId: mailbox.id,
    threadId,
    folder,
    direction: "in",
    messageIdHdr: parsed.messageId,
    inReplyTo: parsed.inReplyTo,
    references: parsed.references,
    fromName: parsed.fromName ?? null,
    fromAddress: parsed.fromAddress,
    to: parsed.to,
    cc: parsed.cc,
    bcc: [],
    subject: parsed.subject ?? null,
    snippet,
    bodyText: parsed.text ? parsed.text.slice(0, 500_000) : null,
    bodyHtml: cleanHtml,
    hasAttachments: attachmentRows.length > 0,
    isStarred: false,
    isRead: false,
    spamScore: spam.score,
    sizeBytes: raw.byteLength + attachmentBytes,
    r2RawKey: job.r2Key,
    deliveryStatus: null,
    sendStatus: null,
    sendError: null,
    receivedAt: parsed.dateMs || job.receivedAt,
  });

  for (const att of attachmentRows) {
    await db.run(
      "INSERT INTO attachments (id, message_id, filename, content_type, size_bytes, r2_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      randomId(), messageId, att.filename, att.contentType, att.size, att.key, Date.now(),
    );
  }

  // User filters (PLAN §5.8).
  folder = await applyFilters(db, mailbox.id, msg.id, folder);

  const domainRow = await repo.getDomain(db, mailbox.domainId);
  await repo.bumpStats(db, { domainId: mailbox.domainId, mailboxId: mailbox.id, direction: "in" });

  await fireWebhooks(db, env, "mail.received", {
    messageId: msg.id, mailbox: mailbox.address, from: parsed.fromAddress,
    subject: parsed.subject ?? null, receivedAt: msg.receivedAt,
  });
  if (folder === "inbox") {
    await notifyMailboxMembers(db, env, mailbox.id, {
      title: parsed.fromName || parsed.fromAddress,
      body: parsed.subject ?? snippet ?? "New email",
      url: `/app/inbox?thread=${threadId}`,
    }).catch(() => undefined);
  }
  void domainRow;
  return { stored: true };
}

async function applyFilters(db: SqlDb, mailboxId: string, messageId: string, currentFolder: string): Promise<string> {
  const msg = await repo.getMessage(db, messageId);
  if (!msg) return currentFolder;
  const filters = await repo.listFilters(db, mailboxId);
  let folder = currentFolder;
  for (const f of filters) {
    if (!f.enabled) continue;
    const match = f.match as { fromContains?: string; fromEquals?: string; subjectContains?: string; hasAttachment?: boolean };
    let ok = true;
    if (match.fromContains && !msg.fromAddress.toLowerCase().includes(match.fromContains.toLowerCase())) ok = false;
    if (match.fromEquals && msg.fromAddress.toLowerCase() !== match.fromEquals.toLowerCase()) ok = false;
    if (match.subjectContains && !(msg.subject ?? "").toLowerCase().includes(match.subjectContains.toLowerCase())) ok = false;
    if (match.hasAttachment && !msg.hasAttachments) ok = false;
    if (!ok) continue;
    const actions = f.actions as { moveTo?: string; labelId?: string; star?: boolean; markRead?: boolean; delete?: boolean };
    if (actions.labelId) await repo.setMessageLabel(db, messageId, actions.labelId, true);
    if (actions.star) await repo.updateMessage(db, messageId, { isStarred: true });
    if (actions.markRead) await repo.updateMessage(db, messageId, { isRead: true });
    if (actions.delete) { await repo.updateMessage(db, messageId, { folder: "trash" }); folder = "trash"; }
    else if (actions.moveTo) { await repo.updateMessage(db, messageId, { folder: actions.moveTo }); folder = actions.moveTo; }
  }
  return folder;
}

/* ---------------- outbound ---------------- */

export interface ProviderContext {
  providerRow: repo.ProviderRow;
  config: ProviderConfig;
  domain: repo.Domain;
}

export async function getDomainProvider(db: SqlDb, env: MailSuiteEnv, domain: repo.Domain): Promise<ProviderContext | null> {
  if (!domain.sendingProviderId) return null;
  const row = await repo.getProviderRow(db, domain.sendingProviderId);
  if (!row) return null;
  const json = await decryptValue(row.configEnc, appSecret(env));
  if (!json) return null;
  let config: ProviderConfig;
  try {
    config = JSON.parse(json) as ProviderConfig;
  } catch {
    return null;
  }
  return { providerRow: row, config, domain };
}

/** Send one queued outbound message row through its domain provider. */
export async function sendOutboundMessage(db: SqlDb, env: MailSuiteEnv, messageId: string): Promise<void> {
  const msg = await repo.getMessage(db, messageId);
  if (!msg) return;
  const mailbox = await repo.getMailbox(db, msg.mailboxId);
  if (!mailbox) return;
  const domain = await repo.getDomain(db, mailbox.domainId);
  if (!domain) return;
  const started = Date.now();

  const ctx = await getDomainProvider(db, env, domain);
  if (!ctx) {
    await repo.updateMessage(db, messageId, { sendStatus: "failed", sendError: "No sending provider configured for this domain." });
    await repo.logSend(db, { messageId, status: "failed", error: "No sending provider configured" });
    return;
  }

  // Suppression check (PLAN §5.7.1).
  for (const rcpt of msg.to) {
    if (await repo.isSuppressed(db, domain.id, rcpt.address)) {
      await repo.updateMessage(db, messageId, {
        sendStatus: "failed",
        sendError: `Recipient ${rcpt.address} is on the suppression list (previous hard bounce or complaint).`,
      });
      await repo.logSend(db, { messageId, provider: ctx.providerRow.provider, status: "failed", error: "suppressed recipient" });
      return;
    }
  }

  // Attachments from R2.
  const attRows = await db.all<{ filename: string; content_type: string; r2_key: string }>(
    "SELECT filename, content_type, r2_key FROM attachments WHERE message_id = ?", messageId,
  );
  const attachments: OutboundMail["attachments"] = [];
  if (env.FILES) {
    for (const a of attRows) {
      const obj = await env.FILES.get(a.r2_key);
      if (!obj) continue;
      const bytes = new Uint8Array(await new Response(obj.body).arrayBuffer());
      let bin = "";
      for (const byte of bytes) bin += String.fromCharCode(byte);
      attachments.push({ filename: a.filename, contentType: a.content_type, contentBase64: btoa(bin) });
    }
  }

  const settings = await getSettings(db);
  const html = appendFooter(msg.bodyHtml, settings.defaultSignatureHtml, mailbox.signatureHtml);
  const mail: OutboundMail = {
    from: mailbox.address,
    fromName: mailbox.displayName ?? undefined,
    to: msg.to.map((t) => t.address),
    cc: msg.cc.map((t) => t.address),
    bcc: msg.bcc.map((t) => t.address),
    subject: msg.subject ?? "",
    html: html ?? undefined,
    text: msg.bodyText ?? undefined,
    headers: {
      "Message-ID": msg.messageIdHdr ?? `<${messageId}@${domain.domain}>`,
      ...(msg.inReplyTo ? { "In-Reply-To": msg.inReplyTo } : {}),
      ...(msg.references.length ? { References: msg.references.join(" ") } : {}),
    },
    attachments,
  };

  const provider = getProvider(ctx.providerRow.provider);
  if (!provider) throw new Error(`Unknown provider ${ctx.providerRow.provider}`);
  try {
    const result = await provider.send(ctx.config, mail, { sendEmailBinding: env.SEND_EMAIL });
    await repo.updateMessage(db, messageId, {
      folder: "sent", sendStatus: "sent", deliveryStatus: "sent", sendError: null,
    });
    await repo.logSend(db, {
      messageId, provider: ctx.providerRow.provider, providerMessageId: result.providerMessageId,
      status: "sent", latencyMs: Date.now() - started,
    });
    await repo.bumpProviderCounter(db, ctx.providerRow.id);
    await repo.bumpStats(db, { domainId: domain.id, mailboxId: mailbox.id, direction: "out", provider: ctx.providerRow.provider });
    await db.run(
      "UPDATE sending_providers SET status = 'verified', last_error = NULL WHERE id = ?", ctx.providerRow.id,
    );
    await fireWebhooks(db, env, "mail.sent", { messageId, providerMessageId: result.providerMessageId });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await repo.updateMessage(db, messageId, { sendStatus: "failed", sendError: message });
    await repo.logSend(db, {
      messageId, provider: ctx.providerRow.provider, status: "failed",
      error: message, latencyMs: Date.now() - started,
    });
    await repo.bumpStats(db, { domainId: domain.id, direction: "out", provider: ctx.providerRow.provider, failures: 1 });
    await db.run("UPDATE sending_providers SET status = 'failing', last_error = ? WHERE id = ?",
      message.slice(0, 500), ctx.providerRow.id);
    throw e; // queue retry policy applies; final attempt leaves the failed state above
  }
}

function appendFooter(html: string | null, adminDefault: string, mailboxSignature: string | null): string | null {
  const sig = mailboxSignature || adminDefault;
  if (!html) return html;
  if (!sig) return html;
  return `${html}<div class="mailsuite-signature" style="margin-top:16px">${sig}</div>`;
}

/**
 * Send a system email (auth, invites, booking) directly through a domain's
 * provider. `fromMailbox` must belong to the domain. Returns provider id used.
 */
export async function sendSystemEmail(
  db: SqlDb,
  env: MailSuiteEnv,
  input: { fromMailbox: repo.Mailbox; to: string; subject: string; html: string; text: string },
): Promise<{ ok: boolean; error?: string }> {
  const domain = await repo.getDomain(db, input.fromMailbox.domainId);
  if (!domain) return { ok: false, error: "Domain missing" };
  const ctx = await getDomainProvider(db, env, domain);
  if (!ctx) return { ok: false, error: "No sending provider configured" };
  const provider = getProvider(ctx.providerRow.provider);
  if (!provider) return { ok: false, error: `Unknown provider ${ctx.providerRow.provider}` };
  try {
    const result = await provider.send(ctx.config, {
      from: input.fromMailbox.address,
      fromName: input.fromMailbox.displayName ?? undefined,
      to: [input.to],
      subject: input.subject,
      html: input.html,
      text: input.text,
    }, { sendEmailBinding: env.SEND_EMAIL });
    await repo.logSend(db, { provider: ctx.providerRow.provider, providerMessageId: result.providerMessageId, status: "sent" });
    await repo.bumpProviderCounter(db, ctx.providerRow.id);
    return { ok: true };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await repo.logSend(db, { provider: ctx.providerRow.provider, status: "failed", error: message });
    return { ok: false, error: message };
  }
}

/** Pick any active mailbox on a domain for system mail (prefers postmaster/admin/local 'noreply'). */
export async function pickSystemMailbox(db: SqlDb, domainId: string): Promise<repo.Mailbox | null> {
  const boxes = await repo.listMailboxes(db, domainId);
  const active = boxes.filter((m) => m.status === "active");
  return (
    active.find((m) => ["noreply", "no-reply", "postmaster", "admin", "hello"].includes(m.localPart)) ??
    active[0] ??
    null
  );
}

/* ---------------- webhooks + push ---------------- */

export async function fireWebhooks(db: SqlDb, env: MailSuiteEnv, event: string, payload: unknown): Promise<void> {
  const hooks = await db.all<{ id: string; url: string; events: string; secret_enc: string | null }>(
    "SELECT * FROM webhooks WHERE enabled = 1",
  );
  for (const h of hooks) {
    let events: string[] = [];
    try { events = JSON.parse(h.events) as string[]; } catch { /* ignore */ }
    if (!events.includes(event)) continue;
    await db.run(
      "INSERT INTO webhook_deliveries (id, webhook_id, event, payload, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)",
      randomId(), h.id, event, JSON.stringify(payload), Date.now(),
    );
    if (env.REMINDERS_QUEUE) {
      await env.REMINDERS_QUEUE.send({ kind: "webhook", deliveryId: undefined, event }).catch(() => undefined);
    }
  }
}

export async function deliverDueWebhooks(db: SqlDb, env: MailSuiteEnv): Promise<void> {
  const rows = await db.all<{ id: string; webhook_id: string; event: string; payload: string; attempts: number }>(
    `SELECT * FROM webhook_deliveries WHERE status IN ('pending', 'retry')
       AND (next_retry_at IS NULL OR next_retry_at <= ?) ORDER BY created_at ASC LIMIT 20`,
    Date.now(),
  );
  for (const row of rows) {
    const hook = await db.first<{ url: string; secret_enc: string | null }>(
      "SELECT url, secret_enc FROM webhooks WHERE id = ?", row.webhook_id,
    );
    if (!hook) {
      await db.run("UPDATE webhook_deliveries SET status = 'failed' WHERE id = ?", row.id);
      continue;
    }
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json", "X-MailSuite-Event": row.event };
      if (hook.secret_enc) {
        const secret = await decryptValue(hook.secret_enc, appSecret(env));
        if (secret) {
          const { hmacHex } = await import("./crypto");
          headers["X-MailSuite-Signature"] = await hmacHex(secret, row.payload);
        }
      }
      const res = await fetch(hook.url, { method: "POST", headers, body: row.payload });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await db.run("UPDATE webhook_deliveries SET status = 'delivered', attempts = attempts + 1 WHERE id = ?", row.id);
    } catch {
      const attempts = row.attempts + 1;
      const status = attempts >= 5 ? "failed" : "retry";
      await db.run(
        "UPDATE webhook_deliveries SET status = ?, attempts = ?, next_retry_at = ? WHERE id = ?",
        status, attempts, Date.now() + attempts * 60_000, row.id,
      );
    }
  }
}

export async function ensureVapidKeys(db: SqlDb, env: MailSuiteEnv) {
  const settings = await getSettings(db);
  if (settings.vapid) return settings.vapid;
  const keys = await generateVapidKeys();
  const { encryptValue } = await import("./crypto");
  const { saveSettings } = await import("./settings");
  settings.vapid = {
    publicKey: keys.publicKey,
    privateKeyEnc: await encryptValue(keys.privateKey, appSecret(env)),
    subject: `mailto:admin@${(await repo.listDomains(db))[0]?.domain ?? "localhost"}`,
  };
  await saveSettings(db, settings);
  return settings.vapid;
}

export async function notifyMailboxMembers(
  db: SqlDb,
  env: MailSuiteEnv,
  mailboxId: string,
  payload: { title: string; body: string; url: string },
): Promise<void> {
  const settings = await getSettings(db);
  if (!settings.features.webPush || !settings.vapid) return;
  const privateKey = await decryptValue(settings.vapid.privateKeyEnc, appSecret(env));
  if (!privateKey) return;
  const keys: VapidKeys = { publicKey: settings.vapid.publicKey, privateKey };
  const members = await repo.listMailboxMembers(db, mailboxId);
  for (const m of members) {
    const subs = await db.all<{ endpoint: string; keys_json: string }>(
      "SELECT endpoint, keys_json FROM push_subscriptions WHERE user_id = ?", String(m.user_id),
    );
    for (const sub of subs) {
      try {
        const parsed = JSON.parse(sub.keys_json) as { p256dh: string; auth: string };
        await sendPush(
          { endpoint: sub.endpoint, p256dh: parsed.p256dh, auth: parsed.auth },
          { title: payload.title, body: payload.body, url: payload.url },
          keys,
          settings.vapid.subject,
        );
      } catch { /* expired subscriptions are pruned by the push service response in production use */ }
    }
  }
}
