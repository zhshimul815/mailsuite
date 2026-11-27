import { apiError, json, readJson, requireApiAdmin, withDb } from "@/lib/api";
import * as repo from "@/lib/repository";
import { getStoredCloudflareClient, EMAIL_WORKER_NAME } from "@/lib/cloudflare";
import { n, s } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withDb(async ({ db }) => {
    await requireApiAdmin(db, req);
    const boxes = await repo.listMailboxes(db);
    const all = [];
    for (const b of boxes) {
      const members = await repo.listMailboxMembers(db, b.id);
      const aliases = (await repo.listAliases(db, b.domainId))
        .filter((a) => s(a.target_mailbox_id) === b.id)
        .map((a) => ({ alias: s(a.address) }));
      const counters = await repo.getCounters(db, b.id);
      all.push({
        ...b, domain: b.domain ?? "", members, aliases,
        quotaMb: Math.round(b.quotaBytes / (1024 * 1024)),
        counters: {
          inboxTotal: counters.inbox?.total ?? 0,
          inboxUnread: counters.inbox?.unread ?? 0,
        },
      });
    }
    const users = await repo.listUsers(db);
    const domains = await repo.listDomains(db);
    return json({ mailboxes: all, users, domains });
  });
}

export async function POST(req: Request) {
  return withDb(async ({ db, env }) => {
    const admin = await requireApiAdmin(db, req);
    const body = await readJson<{
      domainId: string; localPart: string; displayName?: string; kind?: string;
      quotaMb?: number; memberUserIds?: string[];
    }>(req);
    const domain = await repo.getDomain(db, body.domainId);
    if (!domain) return apiError("Domain not found", 404);
    const localPart = (body.localPart ?? "").trim().toLowerCase();
    if (!/^[a-z0-9._-]+$/.test(localPart)) return apiError("Invalid mailbox name");
    const address = `${localPart}@${domain.domain}`;
    if (await repo.getMailboxByAddress(db, address)) return apiError("Mailbox already exists", 409);
    const mailbox = await repo.createMailbox(db, {
      domainId: domain.id, localPart, displayName: body.displayName || undefined,
      kind: body.kind === "shared" ? "shared" : "personal",
      quotaBytes: body.quotaMb ? body.quotaMb * 1024 * 1024 : undefined,
    });
    for (const userId of body.memberUserIds ?? []) {
      await repo.setMailboxMember(db, mailbox.id, userId, "full");
    }
    if (domain.zoneId) {
      const stored = await getStoredCloudflareClient(db, env);
      if (stored) await stored.client.ensureAddressRule(domain.zoneId, address, EMAIL_WORKER_NAME).catch(() => undefined);
    }
    await repo.audit(db, admin.id, "mailbox.created", "mailbox", mailbox.id, { address });
    return json({ mailbox });
  });
}

export async function PATCH(req: Request) {
  return withDb(async ({ db }) => {
    const admin = await requireApiAdmin(db, req);
    const body = await readJson<{
      id: string; displayName?: string; status?: string; quotaMb?: number; signatureHtml?: string | null;
      member?: { userId: string; access: string | null };
      alias?: { alias: string; remove?: boolean };
    }>(req);
    const mailbox = await repo.getMailbox(db, body.id);
    if (!mailbox) return apiError("Mailbox not found", 404);
    if (body.member) {
      await repo.setMailboxMember(db, body.id, body.member.userId, body.member.access);
    }
    if (body.alias) {
      if (body.alias.remove) {
        await db.run("DELETE FROM aliases WHERE address = ?", body.alias.alias.toLowerCase());
      } else {
        const local = body.alias.alias.split("@")[0].toLowerCase();
        await repo.createAlias(db, mailbox.domainId, local, body.id);
      }
    }
    const sets: string[] = [];
    const args: unknown[] = [];
    if (body.displayName !== undefined) { sets.push("display_name = ?"); args.push(body.displayName); }
    if (body.status !== undefined) { sets.push("status = ?"); args.push(body.status); }
    if (body.quotaMb !== undefined) { sets.push("quota_bytes = ?"); args.push(body.quotaMb * 1024 * 1024); }
    if (body.signatureHtml !== undefined) { sets.push("signature_html = ?"); args.push(body.signatureHtml); }
    if (sets.length) {
      args.push(body.id);
      await db.run(`UPDATE mailboxes SET ${sets.join(", ")} WHERE id = ?`, ...args);
    }
    await repo.audit(db, admin.id, "mailbox.updated", "mailbox", body.id);
    const updated = await repo.getMailbox(db, body.id);
    return json({ mailbox: updated });
  });
}

export async function DELETE(req: Request) {
  return withDb(async ({ db }) => {
    const admin = await requireApiAdmin(db, req);
    const id = new URL(req.url).searchParams.get("id");
    if (!id) return apiError("id required");
    const mailbox = await repo.getMailbox(db, id);
    if (!mailbox) return apiError("Mailbox not found", 404);
    await db.run("UPDATE mailboxes SET status = 'disabled' WHERE id = ?", id);
    await db.run("DELETE FROM mailbox_members WHERE mailbox_id = ?", id);
    await repo.audit(db, admin.id, "mailbox.disabled", "mailbox", id, { address: mailbox.address });
    void n;
    return json({ ok: true });
  });
}
