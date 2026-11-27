import { apiError, json, readJson, requireApiAdmin, withDb } from "@/lib/api";
import * as repo from "@/lib/repository";
import { getStoredCloudflareClient } from "@/lib/cloudflare";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withDb(async ({ db }) => {
    await requireApiAdmin(db, req);
    const domains = await repo.listDomains(db);
    const out = [];
    for (const d of domains) {
      const dns = await db.all(
        "SELECT id, type, name, content, purpose FROM dns_records_managed WHERE domain_id = ? ORDER BY created_at ASC", d.id,
      );
      const mailboxes = await repo.listMailboxes(db, d.id);
      out.push({
        id: d.id, domain: d.domain, zoneId: d.zoneId, cfZoneId: d.zoneId,
        routingEnabled: d.routingEnabled, catchAllMailboxId: d.catchAllMailboxId,
        sendingProviderId: d.sendingProviderId, status: d.status,
        dns, mailboxCount: mailboxes.length,
      });
    }
    return json({ domains: out });
  });
}

export async function POST(req: Request) {
  return withDb(async ({ db, env }) => {
    const admin = await requireApiAdmin(db, req);
    const body = await readJson<{ domain: string }>(req);
    const name = (body.domain ?? "").trim().toLowerCase();
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(name)) return apiError("Enter a valid domain");
    if (await repo.getDomainByName(db, name)) return apiError("Domain already added", 409);
    let zoneId: string | null = null;
    const stored = await getStoredCloudflareClient(db, env);
    if (stored) {
      const zones = await stored.client.listZones().catch(() => []);
      zoneId = zones.find((z) => z.name === name)?.id ?? null;
    }
    const domain = await repo.createDomain(db, name, zoneId);
    await repo.audit(db, admin.id, "domain.created", "domain", domain.id, { domain: name });
    return json({ domain });
  });
}

export async function PATCH(req: Request) {
  return withDb(async ({ db }) => {
    const admin = await requireApiAdmin(db, req);
    const body = await readJson<{ id: string; catchAllMailboxId?: string | null; sendingProviderId?: string | null }>(req);
    await repo.updateDomain(db, body.id, {
      catchAllMailboxId: body.catchAllMailboxId, sendingProviderId: body.sendingProviderId,
    });
    const domain = await repo.getDomain(db, body.id);
    if (!domain) return apiError("Domain not found", 404);
    await repo.audit(db, admin.id, "domain.updated", "domain", body.id);
    return json({ domain });
  });
}

export async function DELETE(req: Request) {
  return withDb(async ({ db }) => {
    const admin = await requireApiAdmin(db, req);
    const id = new URL(req.url).searchParams.get("id");
    if (!id) return apiError("id required");
    const boxes = await repo.listMailboxes(db, id);
    if (boxes.length) return apiError("Delete the domain's mailboxes first", 409);
    await db.run("DELETE FROM dns_records_managed WHERE domain_id = ?", id);
    await db.run("DELETE FROM sending_providers WHERE domain_id = ?", id);
    await repo.deleteDomain(db, id);
    await repo.audit(db, admin.id, "domain.deleted", "domain", id);
    return json({ ok: true });
  });
}
