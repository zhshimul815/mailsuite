import { b, n, nn, parseJson, s, sn, type Row, type SqlDb } from "./db";
import { randomId } from "./crypto";

/* ---------- types ---------- */

export type Role = "owner" | "admin" | "staff";

export interface User {
  id: string;
  email: string;
  name: string | null;
  username: string | null;
  role: Role;
  status: string;
  canCreateMailboxes: boolean;
  bookingEnabled: boolean;
  lastLoginAt: number | null;
  createdAt: number;
}

export interface Domain {
  id: string;
  zoneId: string | null;
  domain: string;
  status: string;
  routingEnabled: boolean;
  catchAllMailboxId: string | null;
  sendingProviderId: string | null;
  dmarcPolicy: string;
  wizardStep: number;
  createdAt: number;
}

export interface Mailbox {
  id: string;
  domainId: string;
  localPart: string;
  address: string;
  displayName: string | null;
  kind: string;
  isCatchAll: boolean;
  signatureHtml: string | null;
  quotaBytes: number;
  storageBytes: number;
  status: string;
  createdAt: number;
  domain?: string;
  access?: string;
  unread?: number;
}

export interface MessageRow {
  id: string;
  mailboxId: string;
  threadId: string;
  folder: string;
  direction: string;
  messageIdHdr: string | null;
  inReplyTo: string | null;
  references: string[];
  fromName: string | null;
  fromAddress: string;
  to: { name?: string; address: string }[];
  cc: { name?: string; address: string }[];
  bcc: { name?: string; address: string }[];
  subject: string | null;
  snippet: string | null;
  bodyText: string | null;
  bodyHtml: string | null;
  hasAttachments: boolean;
  isStarred: boolean;
  isRead: boolean;
  spamScore: number;
  sizeBytes: number;
  r2RawKey: string | null;
  deliveryStatus: string | null;
  sendStatus: string | null;
  sendError: string | null;
  receivedAt: number;
}

const mapUser = (r: Row): User => ({
  id: s(r.id), email: s(r.email), name: sn(r.name), username: sn(r.username),
  role: s(r.role) as Role, status: s(r.status),
  canCreateMailboxes: b(r.can_create_mailboxes), bookingEnabled: b(r.booking_enabled),
  lastLoginAt: nn(r.last_login_at), createdAt: n(r.created_at),
});

const mapDomain = (r: Row): Domain => ({
  id: s(r.id), zoneId: sn(r.zone_id), domain: s(r.domain), status: s(r.status),
  routingEnabled: b(r.routing_enabled), catchAllMailboxId: sn(r.catch_all_mailbox_id),
  sendingProviderId: sn(r.sending_provider_id), dmarcPolicy: s(r.dmarc_policy),
  wizardStep: n(r.wizard_step), createdAt: n(r.created_at),
});

const mapMailbox = (r: Row): Mailbox => ({
  id: s(r.id), domainId: s(r.domain_id), localPart: s(r.local_part), address: s(r.address),
  displayName: sn(r.display_name), kind: s(r.kind), isCatchAll: b(r.is_catch_all),
  signatureHtml: sn(r.signature_html), quotaBytes: n(r.quota_bytes), storageBytes: n(r.storage_bytes),
  status: s(r.status), createdAt: n(r.created_at),
  domain: r.domain != null ? s(r.domain) : undefined,
  access: r.access != null ? s(r.access) : undefined,
  unread: r.unread != null ? n(r.unread) : undefined,
});

const mapMessage = (r: Row): MessageRow => ({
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
});

/* ---------- workspace / users / auth ---------- */

export async function getWorkspace(db: SqlDb) {
  return db.first<{ id: string; name: string; setup_completed_at: number | null }>(
    "SELECT * FROM workspaces LIMIT 1",
  );
}

export async function ensureWorkspace(db: SqlDb, name: string) {
  const existing = await getWorkspace(db);
  if (existing) return existing;
  const id = randomId();
  await db.run("INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)", id, name, Date.now());
  return { id, name, setup_completed_at: null };
}

export async function completeSetup(db: SqlDb) {
  await db.run("UPDATE workspaces SET setup_completed_at = ?", Date.now());
}

export async function createUser(db: SqlDb, input: {
  email: string; name?: string; role: Role; status?: string; username?: string;
}): Promise<User> {
  const id = randomId();
  const now = Date.now();
  await db.run(
    `INSERT INTO users (id, email, name, username, role, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    id, input.email.toLowerCase(), input.name ?? null, input.username ?? null, input.role,
    input.status ?? "active", now,
  );
  return (await getUserById(db, id))!;
}

export async function getUserById(db: SqlDb, id: string): Promise<User | null> {
  const r = await db.first("SELECT * FROM users WHERE id = ?", id);
  return r ? mapUser(r) : null;
}

export async function getUserByEmail(db: SqlDb, email: string): Promise<User | null> {
  const r = await db.first("SELECT * FROM users WHERE email = ?", email.toLowerCase());
  return r ? mapUser(r) : null;
}

export async function getUserByUsername(db: SqlDb, username: string): Promise<User | null> {
  const r = await db.first("SELECT * FROM users WHERE username = ?", username.toLowerCase());
  return r ? mapUser(r) : null;
}

export async function listUsers(db: SqlDb): Promise<User[]> {
  const rows = await db.all("SELECT * FROM users ORDER BY created_at ASC");
  return rows.map(mapUser);
}

export async function updateUser(db: SqlDb, id: string, patch: Partial<{
  name: string | null; role: Role; status: string; username: string | null;
  canCreateMailboxes: boolean; bookingEnabled: boolean; lastLoginAt: number;
}>): Promise<void> {
  const cols: string[] = [];
  const vals: unknown[] = [];
  const add = (col: string, v: unknown) => { cols.push(`${col} = ?`); vals.push(v); };
  if (patch.name !== undefined) add("name", patch.name);
  if (patch.role !== undefined) add("role", patch.role);
  if (patch.status !== undefined) add("status", patch.status);
  if (patch.username !== undefined) add("username", patch.username);
  if (patch.canCreateMailboxes !== undefined) add("can_create_mailboxes", patch.canCreateMailboxes ? 1 : 0);
  if (patch.bookingEnabled !== undefined) add("booking_enabled", patch.bookingEnabled ? 1 : 0);
  if (patch.lastLoginAt !== undefined) add("last_login_at", patch.lastLoginAt);
  if (!cols.length) return;
  vals.push(id);
  await db.run(`UPDATE users SET ${cols.join(", ")} WHERE id = ?`, ...vals);
}

export async function audit(db: SqlDb, actorId: string | null, action: string, targetType?: string, targetId?: string, meta?: unknown) {
  await db.run(
    "INSERT INTO audit_log (id, actor_id, action, target_type, target_id, meta, at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    randomId(), actorId, action, targetType ?? null, targetId ?? null,
    meta != null ? JSON.stringify(meta) : null, Date.now(),
  );
}

/* ---------- domains / providers ---------- */

export async function listDomains(db: SqlDb): Promise<Domain[]> {
  return (await db.all("SELECT * FROM domains ORDER BY created_at ASC")).map(mapDomain);
}

export async function getDomain(db: SqlDb, id: string): Promise<Domain | null> {
  const r = await db.first("SELECT * FROM domains WHERE id = ?", id);
  return r ? mapDomain(r) : null;
}

export async function getDomainByName(db: SqlDb, domain: string): Promise<Domain | null> {
  const r = await db.first("SELECT * FROM domains WHERE domain = ?", domain.toLowerCase());
  return r ? mapDomain(r) : null;
}

export async function createDomain(db: SqlDb, domain: string, zoneId: string | null): Promise<Domain> {
  const id = randomId();
  await db.run(
    "INSERT INTO domains (id, zone_id, domain, created_at) VALUES (?, ?, ?, ?)",
    id, zoneId, domain.toLowerCase(), Date.now(),
  );
  return (await getDomain(db, id))!;
}

export async function updateDomain(db: SqlDb, id: string, patch: Partial<{
  status: string; routingEnabled: boolean; catchAllMailboxId: string | null;
  sendingProviderId: string | null; dmarcPolicy: string; wizardStep: number; zoneId: string | null;
}>): Promise<void> {
  const cols: string[] = [];
  const vals: unknown[] = [];
  const add = (c: string, v: unknown) => { cols.push(`${c} = ?`); vals.push(v); };
  if (patch.status !== undefined) add("status", patch.status);
  if (patch.routingEnabled !== undefined) add("routing_enabled", patch.routingEnabled ? 1 : 0);
  if (patch.catchAllMailboxId !== undefined) add("catch_all_mailbox_id", patch.catchAllMailboxId);
  if (patch.sendingProviderId !== undefined) add("sending_provider_id", patch.sendingProviderId);
  if (patch.dmarcPolicy !== undefined) add("dmarc_policy", patch.dmarcPolicy);
  if (patch.wizardStep !== undefined) add("wizard_step", patch.wizardStep);
  if (patch.zoneId !== undefined) add("zone_id", patch.zoneId);
  if (!cols.length) return;
  vals.push(id);
  await db.run(`UPDATE domains SET ${cols.join(", ")} WHERE id = ?`, ...vals);
}

export async function deleteDomain(db: SqlDb, id: string): Promise<void> {
  await db.run("DELETE FROM domains WHERE id = ?", id);
}

export interface ProviderRow {
  id: string; domainId: string; provider: string; configEnc: string;
  status: string; lastError: string | null; dailyCounter: number; counterDate: string | null;
}

export async function listProviders(db: SqlDb, domainId?: string): Promise<ProviderRow[]> {
  const rows = domainId
    ? await db.all("SELECT * FROM sending_providers WHERE domain_id = ?", domainId)
    : await db.all("SELECT * FROM sending_providers");
  return rows.map((r) => ({
    id: s(r.id), domainId: s(r.domain_id), provider: s(r.provider), configEnc: s(r.config_enc),
    status: s(r.status), lastError: sn(r.last_error), dailyCounter: n(r.daily_counter),
    counterDate: sn(r.counter_date),
  }));
}

export async function getProviderRow(db: SqlDb, id: string): Promise<ProviderRow | null> {
  const rows = await listProviders(db);
  return rows.find((p) => p.id === id) ?? null;
}

export async function upsertProvider(db: SqlDb, input: {
  id?: string; domainId: string; provider: string; configEnc: string; status?: string; lastError?: string | null;
}): Promise<ProviderRow> {
  const now = Date.now();
  if (input.id) {
    await db.run(
      "UPDATE sending_providers SET provider = ?, config_enc = ?, status = ?, last_error = ?, updated_at = ? WHERE id = ?",
      input.provider, input.configEnc, input.status ?? "unverified", input.lastError ?? null, now, input.id,
    );
    return (await getProviderRow(db, input.id))!;
  }
  const id = randomId();
  await db.run(
    `INSERT INTO sending_providers (id, domain_id, provider, config_enc, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    id, input.domainId, input.provider, input.configEnc, input.status ?? "unverified", now, now,
  );
  return (await getProviderRow(db, id))!;
}

export async function bumpProviderCounter(db: SqlDb, providerId: string): Promise<number> {
  const today = new Date().toISOString().slice(0, 10);
  const row = await getProviderRow(db, providerId);
  if (!row) return 0;
  const next = row.counterDate === today ? row.dailyCounter + 1 : 1;
  await db.run(
    "UPDATE sending_providers SET daily_counter = ?, counter_date = ? WHERE id = ?",
    next, today, providerId,
  );
  return next;
}

/* ---------- mailboxes ---------- */

export async function createMailbox(db: SqlDb, input: {
  domainId: string; localPart: string; displayName?: string; kind?: string;
  isCatchAll?: boolean; signatureHtml?: string | null; quotaBytes?: number;
}): Promise<Mailbox> {
  const domain = await getDomain(db, input.domainId);
  if (!domain) throw new Error("Domain not found");
  const id = randomId();
  const local = input.localPart.toLowerCase();
  await db.run(
    `INSERT INTO mailboxes (id, domain_id, local_part, address, display_name, kind, is_catch_all, signature_html, quota_bytes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, input.domainId, local, `${local}@${domain.domain}`, input.displayName ?? null,
    input.kind ?? "personal", input.isCatchAll ? 1 : 0, input.signatureHtml ?? null,
    input.quotaBytes ?? 1073741824, Date.now(),
  );
  if (input.isCatchAll) await updateDomain(db, domain.id, { catchAllMailboxId: id });
  return (await getMailbox(db, id))!;
}

export async function getMailbox(db: SqlDb, id: string): Promise<Mailbox | null> {
  const r = await db.first(
    "SELECT m.*, d.domain AS domain FROM mailboxes m JOIN domains d ON d.id = m.domain_id WHERE m.id = ?", id,
  );
  return r ? mapMailbox(r) : null;
}

export async function getMailboxByAddress(db: SqlDb, address: string): Promise<Mailbox | null> {
  const r = await db.first(
    "SELECT m.*, d.domain AS domain FROM mailboxes m JOIN domains d ON d.id = m.domain_id WHERE m.address = ?",
    address.toLowerCase(),
  );
  return r ? mapMailbox(r) : null;
}

export async function listMailboxes(db: SqlDb, domainId?: string): Promise<Mailbox[]> {
  const rows = domainId
    ? await db.all("SELECT m.*, d.domain AS domain FROM mailboxes m JOIN domains d ON d.id = m.domain_id WHERE m.domain_id = ? ORDER BY m.address", domainId)
    : await db.all("SELECT m.*, d.domain AS domain FROM mailboxes m JOIN domains d ON d.id = m.domain_id ORDER BY m.address");
  return rows.map(mapMailbox);
}

export async function listMailboxesForUser(db: SqlDb, userId: string): Promise<Mailbox[]> {
  const rows = await db.all(
    `SELECT m.*, d.domain AS domain, mm.access AS access,
       (SELECT COALESCE(SUM(unread), 0) FROM mailbox_counters c WHERE c.mailbox_id = m.id) AS unread
     FROM mailboxes m
     JOIN domains d ON d.id = m.domain_id
     JOIN mailbox_members mm ON mm.mailbox_id = m.id AND mm.user_id = ?
     WHERE m.status = 'active'
     ORDER BY m.address`,
    userId,
  );
  return rows.map(mapMailbox);
}

export async function setMailboxMember(db: SqlDb, mailboxId: string, userId: string, access: string | null) {
  if (access === null) {
    await db.run("DELETE FROM mailbox_members WHERE mailbox_id = ? AND user_id = ?", mailboxId, userId);
  } else {
    await db.run(
      `INSERT INTO mailbox_members (mailbox_id, user_id, access) VALUES (?, ?, ?)
       ON CONFLICT(mailbox_id, user_id) DO UPDATE SET access = excluded.access`,
      mailboxId, userId, access,
    );
  }
}

export async function listMailboxMembers(db: SqlDb, mailboxId: string) {
  return db.all(
    `SELECT mm.mailbox_id, mm.user_id, mm.access, u.email, u.name, u.role
     FROM mailbox_members mm JOIN users u ON u.id = mm.user_id WHERE mm.mailbox_id = ?`,
    mailboxId,
  );
}

export async function userMailboxAccess(db: SqlDb, userId: string, mailboxId: string): Promise<string | null> {
  const r = await db.first<{ access: string }>(
    "SELECT access FROM mailbox_members WHERE mailbox_id = ? AND user_id = ?", mailboxId, userId,
  );
  return r?.access ?? null;
}

export async function createAlias(db: SqlDb, domainId: string, localPart: string, targetMailboxId: string) {
  const domain = await getDomain(db, domainId);
  if (!domain) throw new Error("Domain not found");
  const id = randomId();
  await db.run(
    "INSERT INTO aliases (id, domain_id, local_part, address, target_mailbox_id, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    id, domainId, localPart.toLowerCase(), `${localPart.toLowerCase()}@${domain.domain}`, targetMailboxId, Date.now(),
  );
  return id;
}

export async function listAliases(db: SqlDb, domainId?: string) {
  return domainId
    ? db.all("SELECT * FROM aliases WHERE domain_id = ? ORDER BY address", domainId)
    : db.all("SELECT * FROM aliases ORDER BY address");
}

/** Resolve an envelope recipient to a mailbox: exact → alias → plus-tag base → catch-all. */
export async function resolveRecipient(db: SqlDb, address: string): Promise<{ mailbox: Mailbox; tag: string | null } | null> {
  const addr = address.toLowerCase();
  const direct = await getMailboxByAddress(db, addr);
  if (direct && direct.status === "active") return { mailbox: direct, tag: null };

  const alias = await db.first<{ target_mailbox_id: string }>(
    "SELECT target_mailbox_id FROM aliases WHERE address = ?", addr,
  );
  if (alias) {
    const mb = await getMailbox(db, alias.target_mailbox_id);
    if (mb) return { mailbox: mb, tag: null };
  }

  const at = addr.lastIndexOf("@");
  if (at > 0) {
    const local = addr.slice(0, at);
    const domainPart = addr.slice(at + 1);
    const plus = local.indexOf("+");
    if (plus > 0) {
      const base = await getMailboxByAddress(db, `${local.slice(0, plus)}@${domainPart}`);
      if (base && base.status === "active") return { mailbox: base, tag: local.slice(plus + 1) };
    }
    const domain = await getDomainByName(db, domainPart);
    if (domain?.catchAllMailboxId) {
      const mb = await getMailbox(db, domain.catchAllMailboxId);
      if (mb) return { mailbox: mb, tag: null };
    }
  }
  return null;
}

/* ---------- messages / threads ---------- */

export async function findThreadByHeaderId(db: SqlDb, mailboxId: string, headerId: string): Promise<string | null> {
  const r = await db.first<{ thread_id: string }>(
    "SELECT thread_id FROM messages WHERE mailbox_id = ? AND message_id_hdr = ? LIMIT 1",
    mailboxId, headerId,
  );
  return r?.thread_id ?? null;
}

export async function findThreadBySubject(db: SqlDb, mailboxId: string, subjectNorm: string, sinceMs: number): Promise<string | null> {
  const r = await db.first<{ id: string }>(
    "SELECT id FROM threads WHERE mailbox_id = ? AND subject_norm = ? AND last_message_at >= ? ORDER BY last_message_at DESC LIMIT 1",
    mailboxId, subjectNorm, sinceMs,
  );
  return r?.id ?? null;
}

export async function createThread(db: SqlDb, mailboxId: string, subjectNorm: string, subject: string | null): Promise<string> {
  const id = randomId();
  await db.run(
    "INSERT INTO threads (id, mailbox_id, subject_norm, subject, last_message_at) VALUES (?, ?, ?, ?, ?)",
    id, mailboxId, subjectNorm, subject, Date.now(),
  );
  return id;
}

export async function insertMessage(db: SqlDb, m: Omit<MessageRow, "id"> & { id?: string }): Promise<MessageRow> {
  const id = m.id ?? randomId();
  await db.run(
    `INSERT INTO messages (id, mailbox_id, thread_id, folder, direction, message_id_hdr, in_reply_to, references_json,
       from_name, from_address, to_json, cc_json, bcc_json, subject, snippet, body_text, body_html, has_attachments,
       is_starred, is_read, spam_score, size_bytes, r2_raw_key, delivery_status, send_status, send_error, received_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, m.mailboxId, m.threadId, m.folder, m.direction, m.messageIdHdr, m.inReplyTo, JSON.stringify(m.references),
    m.fromName, m.fromAddress, JSON.stringify(m.to), JSON.stringify(m.cc), JSON.stringify(m.bcc), m.subject,
    m.snippet, m.bodyText, m.bodyHtml, m.hasAttachments ? 1 : 0, m.isStarred ? 1 : 0, m.isRead ? 1 : 0,
    m.spamScore, m.sizeBytes, m.r2RawKey, m.deliveryStatus, m.sendStatus, m.sendError, m.receivedAt, Date.now(),
  );
  await db.run(
    `UPDATE threads SET last_message_at = MAX(last_message_at, ?), message_count = message_count + 1,
       unread_count = unread_count + ? WHERE id = ?`,
    m.receivedAt, m.isRead ? 0 : 1, m.threadId,
  );
  await adjustCounter(db, m.mailboxId, m.folder, m.isRead ? 0 : 1, 1);
  if (m.sizeBytes > 0) {
    await db.run("UPDATE mailboxes SET storage_bytes = storage_bytes + ? WHERE id = ?", m.sizeBytes, m.mailboxId);
  }
  return (await getMessage(db, id))!;
}

export async function getMessage(db: SqlDb, id: string): Promise<MessageRow | null> {
  const r = await db.first("SELECT * FROM messages WHERE id = ?", id);
  return r ? mapMessage(r) : null;
}

export async function listMessages(db: SqlDb, opts: {
  mailboxId: string; folder?: string; labelId?: string; search?: string;
  limit?: number; offset?: number; unreadOnly?: boolean;
}): Promise<{ rows: MessageRow[]; total: number }> {
  const limit = Math.min(opts.limit ?? 50, 200);
  const offset = opts.offset ?? 0;
  const where: string[] = ["m.mailbox_id = ?"];
  const params: unknown[] = [opts.mailboxId];
  if (opts.folder) { where.push("m.folder = ?"); params.push(opts.folder); }
  if (opts.unreadOnly) where.push("m.is_read = 0");
  if (opts.labelId) {
    where.push("m.id IN (SELECT message_id FROM message_labels WHERE label_id = ?)");
    params.push(opts.labelId);
  }
  if (opts.search) {
    where.push("(m.subject LIKE ? OR m.from_address LIKE ? OR m.from_name LIKE ? OR m.snippet LIKE ?)");
    const like = `%${opts.search}%`;
    params.push(like, like, like, like);
  }
  const whereSql = where.join(" AND ");
  const totalRow = await db.first<{ c: number }>(
    `SELECT COUNT(*) AS c FROM messages m WHERE ${whereSql}`, ...params,
  );
  const rows = await db.all(
    `SELECT m.* FROM messages m WHERE ${whereSql} ORDER BY m.received_at DESC LIMIT ? OFFSET ?`,
    ...params, limit, offset,
  );
  return { rows: rows.map(mapMessage), total: totalRow?.c ?? 0 };
}

/** FTS5 search with Gmail-style operators parsed by the caller into `filters`. */
export async function searchMessagesFts(db: SqlDb, opts: {
  mailboxId: string; query: string; from?: string; hasAttachment?: boolean;
  before?: number; after?: number; limit?: number;
}): Promise<MessageRow[]> {
  const limit = Math.min(opts.limit ?? 50, 200);
  const where: string[] = ["m.mailbox_id = ?"];
  const params: unknown[] = [opts.mailboxId];
  let join = "";
  if (opts.query.trim()) {
    join = "JOIN messages_fts f ON f.rowid = m.rowid";
    where.push("messages_fts MATCH ?");
    params.push(opts.query.trim().split(/\s+/).map((t) => `"${t.replace(/"/g, "")}"`).join(" "));
  }
  if (opts.from) { where.push("m.from_address LIKE ?"); params.push(`%${opts.from}%`); }
  if (opts.hasAttachment) where.push("m.has_attachments = 1");
  if (opts.before) { where.push("m.received_at < ?"); params.push(opts.before); }
  if (opts.after) { where.push("m.received_at > ?"); params.push(opts.after); }
  const rows = await db.all(
    `SELECT m.* FROM messages m ${join} WHERE ${where.join(" AND ")} ORDER BY m.received_at DESC LIMIT ?`,
    ...params, limit,
  );
  return rows.map(mapMessage);
}

export async function adjustCounter(db: SqlDb, mailboxId: string, folder: string, unreadDelta: number, totalDelta: number) {
  await db.run(
    `INSERT INTO mailbox_counters (mailbox_id, folder, unread, total) VALUES (?, ?, MAX(0, ?), MAX(0, ?))
     ON CONFLICT(mailbox_id, folder) DO UPDATE SET unread = MAX(0, unread + ?), total = MAX(0, total + ?)`,
    mailboxId, folder, unreadDelta, totalDelta, unreadDelta, totalDelta,
  );
}

export async function getCounters(db: SqlDb, mailboxId: string) {
  const rows = await db.all("SELECT folder, unread, total FROM mailbox_counters WHERE mailbox_id = ?", mailboxId);
  const out: Record<string, { unread: number; total: number }> = {};
  for (const r of rows) out[s(r.folder)] = { unread: n(r.unread), total: n(r.total) };
  return out;
}

export async function updateMessage(db: SqlDb, id: string, patch: Partial<{
  folder: string; isRead: boolean; isStarred: boolean; deliveryStatus: string | null;
  sendStatus: string | null; sendError: string | null; bodyHtml: string | null; bodyText: string | null;
  subject: string | null; toJson: string; snippet: string | null;
}>): Promise<void> {
  const before = await getMessage(db, id);
  if (!before) return;
  const cols: string[] = [];
  const vals: unknown[] = [];
  const add = (c: string, v: unknown) => { cols.push(`${c} = ?`); vals.push(v); };
  if (patch.folder !== undefined) add("folder", patch.folder);
  if (patch.isRead !== undefined) add("is_read", patch.isRead ? 1 : 0);
  if (patch.isStarred !== undefined) add("is_starred", patch.isStarred ? 1 : 0);
  if (patch.deliveryStatus !== undefined) add("delivery_status", patch.deliveryStatus);
  if (patch.sendStatus !== undefined) add("send_status", patch.sendStatus);
  if (patch.sendError !== undefined) add("send_error", patch.sendError);
  if (patch.bodyHtml !== undefined) add("body_html", patch.bodyHtml);
  if (patch.bodyText !== undefined) add("body_text", patch.bodyText);
  if (patch.subject !== undefined) add("subject", patch.subject);
  if (patch.toJson !== undefined) add("to_json", patch.toJson);
  if (patch.snippet !== undefined) add("snippet", patch.snippet);
  if (cols.length) {
    vals.push(id);
    await db.run(`UPDATE messages SET ${cols.join(", ")} WHERE id = ?`, ...vals);
  }
  // Counter maintenance for folder/read transitions.
  if (patch.folder !== undefined && patch.folder !== before.folder) {
    await adjustCounter(db, before.mailboxId, before.folder, before.isRead ? 0 : -1, -1);
    const nowRead = patch.isRead !== undefined ? patch.isRead : before.isRead;
    await adjustCounter(db, before.mailboxId, patch.folder, nowRead ? 0 : 1, 1);
  } else if (patch.isRead !== undefined && patch.isRead !== before.isRead) {
    await adjustCounter(db, before.mailboxId, before.folder, patch.isRead ? -1 : 1, 0);
    await db.run(
      "UPDATE threads SET unread_count = MAX(0, unread_count + ?) WHERE id = ?",
      patch.isRead ? -1 : 1, before.threadId,
    );
  }
}

export async function deleteMessage(db: SqlDb, id: string): Promise<void> {
  const m = await getMessage(db, id);
  if (!m) return;
  await db.run("DELETE FROM message_labels WHERE message_id = ?", id);
  await db.run("DELETE FROM attachments WHERE message_id = ?", id);
  await db.run("DELETE FROM messages WHERE id = ?", id);
  await adjustCounter(db, m.mailboxId, m.folder, m.isRead ? 0 : -1, -1);
  await db.run(
    "UPDATE threads SET message_count = MAX(0, message_count - 1), unread_count = MAX(0, unread_count - ?) WHERE id = ?",
    m.isRead ? 0 : 1, m.threadId,
  );
  if (m.sizeBytes > 0) {
    await db.run("UPDATE mailboxes SET storage_bytes = MAX(0, storage_bytes - ?) WHERE id = ?", m.sizeBytes, m.mailboxId);
  }
}

/* ---------- labels / filters / rules ---------- */

export async function listLabels(db: SqlDb, mailboxId: string) {
  return db.all("SELECT * FROM labels WHERE mailbox_id = ? ORDER BY name", mailboxId);
}

export async function createLabel(db: SqlDb, mailboxId: string, name: string, colour: string) {
  const id = randomId();
  await db.run("INSERT INTO labels (id, mailbox_id, name, colour, created_at) VALUES (?, ?, ?, ?, ?)",
    id, mailboxId, name, colour, Date.now());
  return id;
}

export async function setMessageLabel(db: SqlDb, messageId: string, labelId: string, on: boolean) {
  if (on) {
    await db.run("INSERT OR IGNORE INTO message_labels (message_id, label_id) VALUES (?, ?)", messageId, labelId);
  } else {
    await db.run("DELETE FROM message_labels WHERE message_id = ? AND label_id = ?", messageId, labelId);
  }
}

export async function listMessageLabels(db: SqlDb, messageId: string): Promise<string[]> {
  const rows = await db.all("SELECT label_id FROM message_labels WHERE message_id = ?", messageId);
  return rows.map((r) => s(r.label_id));
}

export async function listFilters(db: SqlDb, mailboxId: string) {
  const rows = await db.all("SELECT * FROM filters WHERE mailbox_id = ? ORDER BY priority ASC", mailboxId);
  return rows.map((r) => ({
    id: s(r.id), mailboxId: s(r.mailbox_id), priority: n(r.priority),
    match: parseJson(r.match_json, {}), actions: parseJson(r.actions_json, {}), enabled: b(r.enabled),
  }));
}

export async function listAddressRules(db: SqlDb, mailboxId: string) {
  const rows = await db.all("SELECT * FROM address_rules WHERE mailbox_id = ?", mailboxId);
  return rows.map((r) => ({ id: s(r.id), address: s(r.address), kind: s(r.kind) }));
}

/* ---------- send log / delivery / stats ---------- */

export async function logSend(db: SqlDb, input: {
  messageId?: string | null; provider?: string | null; providerMessageId?: string | null;
  status: string; error?: string | null; latencyMs?: number;
}) {
  await db.run(
    "INSERT INTO send_log (id, message_id, provider, provider_message_id, status, error, latency_ms, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    randomId(), input.messageId ?? null, input.provider ?? null, input.providerMessageId ?? null,
    input.status, input.error ?? null, input.latencyMs ?? null, Date.now(),
  );
}

export async function bumpStats(db: SqlDb, input: {
  domainId?: string; mailboxId?: string; direction: string; provider?: string; count?: number; failures?: number;
}) {
  const date = new Date().toISOString().slice(0, 10);
  await db.run(
    `INSERT INTO stats_daily (date, domain_id, mailbox_id, direction, provider, count, failures)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(date, domain_id, mailbox_id, direction, provider) DO UPDATE SET
       count = count + excluded.count, failures = failures + excluded.failures`,
    date, input.domainId ?? "", input.mailboxId ?? "", input.direction, input.provider ?? "",
    input.count ?? 1, input.failures ?? 0,
  );
}

export async function addSuppression(db: SqlDb, domainId: string | null, address: string, reason: string) {
  await db.run(
    "INSERT OR IGNORE INTO suppressions (id, domain_id, address, reason, created_at) VALUES (?, ?, ?, ?, ?)",
    randomId(), domainId, address.toLowerCase(), reason, Date.now(),
  );
}

export async function isSuppressed(db: SqlDb, domainId: string, address: string): Promise<boolean> {
  const r = await db.first(
    "SELECT id FROM suppressions WHERE address = ? AND (domain_id = ? OR domain_id IS NULL)",
    address.toLowerCase(), domainId,
  );
  return !!r;
}

export async function listSuppressions(db: SqlDb) {
  return db.all("SELECT * FROM suppressions ORDER BY created_at DESC LIMIT 500");
}
