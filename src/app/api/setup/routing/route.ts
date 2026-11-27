import { apiError, json, readJson, withDb } from "@/lib/api";
import { authorizeSetup } from "@/lib/setup-auth";
import { getStoredCloudflareClient, routingDnsRecords, dmarcRecord, EMAIL_WORKER_NAME } from "@/lib/cloudflare";
import { randomId } from "@/lib/crypto";
import * as repo from "@/lib/repository";

export const dynamic = "force-dynamic";

interface StepResult { step: string; ok: boolean; detail: string }

/**
 * Wizard step 4: one-click Email Routing + DNS (PLAN §6.3).
 * Enables routing, warns on existing MX, writes MX/SPF/DMARC, creates an
 * address rule per existing mailbox, applies the catch-all setting.
 */
export async function POST(req: Request) {
  return withDb(async ({ db, env }) => {
    const body = await readJson<{ token?: string; domainId: string; catchAll?: "owner" | "off"; dmarcPolicy?: string; confirmReplaceMx?: boolean }>(req);
    await authorizeSetup(db, env, body.token);
    const domain = await repo.getDomain(db, body.domainId);
    if (!domain?.zoneId) return apiError("Domain not found or has no Cloudflare zone", 404);
    const stored = await getStoredCloudflareClient(db, env);
    if (!stored) return apiError("Connect Cloudflare first", 409);
    const { client } = stored;
    const zoneId = domain.zoneId;
    const results: StepResult[] = [];

    // Existing MX warning.
    const existing = await client.listDnsRecords(zoneId);
    const foreignMx = existing.filter((r) => r.type === "MX" && !r.content.includes("mx.cloudflare.net"));
    if (foreignMx.length) {
      results.push({
        step: "Existing MX records", ok: false,
        detail: `This domain already receives mail via ${foreignMx.map((r) => r.content).join(", ")}. Continuing replaces inbound delivery with Cloudflare Email Routing.`,
      });
      if (body.confirmReplaceMx !== true) {
        return json({ ok: false, needsConfirm: true, results });
      }
      for (const r of foreignMx) await client.deleteDnsRecord(zoneId, r.id);
    }

    try {
      await client.enableRouting(zoneId);
      results.push({ step: "Email Routing enabled", ok: true, detail: "Routing is on for this zone." });
    } catch (e) {
      results.push({ step: "Email Routing enabled", ok: false, detail: e instanceof Error ? e.message : String(e) });
    }

    // SPF merge: keep one SPF record, add the routing include.
    const records = [...routingDnsRecords(domain.domain), dmarcRecord(domain.domain)];
    for (const rec of records) {
      try {
        const { record, created } = await client.ensureDnsRecord(zoneId, rec);
        const managed = await db.all(
          "SELECT id FROM dns_records_managed WHERE domain_id = ? AND type = ? AND name = ? AND content = ?",
          domain.id, rec.type, rec.name, rec.content,
        );
        if (!managed.length) {
          await db.run(
            "INSERT INTO dns_records_managed (id, domain_id, cf_record_id, type, name, content, purpose, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            randomId(), domain.id, record.id, rec.type, rec.name, rec.content, rec.purpose, Date.now(),
          );
        }
        results.push({ step: `DNS ${rec.type} ${rec.name}`, ok: true, detail: created ? `Created: ${rec.content}` : `Already present: ${rec.content}` });
      } catch (e) {
        results.push({ step: `DNS ${rec.type} ${rec.name}`, ok: false, detail: e instanceof Error ? e.message : String(e) });
      }
    }

    // Address rules for existing mailboxes.
    const mailboxes = await repo.listMailboxes(db, domain.id);
    for (const mb of mailboxes) {
      try {
        await client.ensureAddressRule(zoneId, mb.address, EMAIL_WORKER_NAME);
        results.push({ step: `Routing rule ${mb.address}`, ok: true, detail: `→ Worker ${EMAIL_WORKER_NAME}` });
      } catch (e) {
        results.push({ step: `Routing rule ${mb.address}`, ok: false, detail: e instanceof Error ? e.message : String(e) });
      }
    }

    // Catch-all.
    const catchAllMode = body.catchAll ?? (domain.catchAllMailboxId ? "owner" : "off");
    if (catchAllMode === "owner") {
      const ownerMailbox = mailboxes.find((m) => m.id === domain.catchAllMailboxId) ?? mailboxes[0];
      if (ownerMailbox) {
        try {
          await client.setCatchAllRule(zoneId, EMAIL_WORKER_NAME, true);
          await repo.updateDomain(db, domain.id, { catchAllMailboxId: ownerMailbox.id, routingEnabled: true });
          results.push({ step: "Catch-all", ok: true, detail: `Enabled → ${ownerMailbox.address} (stored per-message by envelope address)` });
        } catch (e) {
          results.push({ step: "Catch-all", ok: false, detail: e instanceof Error ? e.message : String(e) });
        }
      }
    } else {
      await client.setCatchAllRule(zoneId, EMAIL_WORKER_NAME, false).catch(() => undefined);
      await repo.updateDomain(db, domain.id, { routingEnabled: true });
      results.push({ step: "Catch-all", ok: true, detail: "Off. Unknown addresses are rejected by Cloudflare." });
    }

    await repo.audit(db, null, "setup.routing_applied", "domain", domain.id, { results: results.length });
    return json({ ok: results.every((r) => r.ok), results });
  });
}
