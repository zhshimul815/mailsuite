import { apiError, json, readJson, requireApiAdmin, withDb } from "@/lib/api";
import { appSecret } from "@/lib/bindings";
import { decryptValue, encryptValue } from "@/lib/crypto";
import { getProvider, listProviders } from "@/lib/email/providers";
import * as repo from "@/lib/repository";

export const dynamic = "force-dynamic";

const CATALOGUE_META: Record<string, { name: string; description: string }> = {
  resend: { name: "Resend", description: "API-key sending. Domain verification + DKIM handled in the Resend dashboard." },
  ses: { name: "Amazon SES", description: "AWS Signature V4 sending via the SESv2 API. Lowest cost at volume." },
  cloudflare: { name: "Cloudflare Email Sending", description: "Uses the Worker's send_email binding. Workers Paid, beta." },
};

/** Provider catalogue + configured providers (secrets never returned). */
export async function GET(req: Request) {
  return withDb(async ({ db }) => {
    await requireApiAdmin(db, req);
    const catalogue = listProviders().map((p) => ({
      id: p.id,
      name: CATALOGUE_META[p.id]?.name ?? p.id,
      description: CATALOGUE_META[p.id]?.description ?? "",
      limits: p.limits(),
    }));
    const rows = await repo.listProviders(db);
    return json({ catalogue, providers: rows });
  });
}

export async function POST(req: Request) {
  return withDb(async ({ db, env }) => {
    const admin = await requireApiAdmin(db, req);
    const body = await readJson<{ domainId: string; provider: string; config: Record<string, unknown>; makeDefault?: boolean }>(req);
    const provider = getProvider(body.provider);
    if (!provider) return apiError("Unknown provider");
    const domain = await repo.getDomain(db, body.domainId);
    if (!domain) return apiError("Domain not found", 404);
    const config = { ...(body.config ?? {}) } as Record<string, unknown>;
    if (body.provider === "resend" && !config.domain) config.domain = domain.domain;
    const validation = await provider.validateConfig(config as never);
    if (!validation.ok) return apiError(validation.errors.join(" "), 400);
    const configEnc = await encryptValue(JSON.stringify(config), appSecret(env));
    const existing = (await repo.listProviders(db, domain.id)).find((p) => p.provider === body.provider);
    const row = await repo.upsertProvider(db, {
      id: existing?.id, domainId: domain.id, provider: body.provider, configEnc, status: "unverified",
    });
    if (body.makeDefault !== false) await repo.updateDomain(db, domain.id, { sendingProviderId: row.id });
    await repo.audit(db, admin.id, "provider.created", "domain", domain.id, { provider: body.provider });
    return json({ provider: row, dnsRecords: provider.requiredDns(domain.domain, config as never) });
  });
}

export async function PATCH(req: Request) {
  return withDb(async ({ db, env }) => {
    const admin = await requireApiAdmin(db, req);
    const body = await readJson<{ id: string; config?: Record<string, unknown>; action?: string; testRecipient?: string }>(req);
    const row = await repo.getProviderRow(db, body.id);
    if (!row) return apiError("Provider not found", 404);
    const provider = getProvider(row.provider);
    if (!provider) return apiError("Unknown provider");
    const domain = await repo.getDomain(db, row.domainId);
    const currentJson = await decryptValue(row.configEnc, appSecret(env));
    let config: Record<string, unknown> = {};
    try { config = JSON.parse(currentJson ?? "{}") as Record<string, unknown>; } catch { /* ignore */ }

    if (body.action === "test") {
      if (!body.testRecipient) return apiError("testRecipient required");
      try {
        const result = await provider.send(config as never, {
          from: `test@${domain?.domain ?? "localhost"}`,
          fromName: "MailSuite",
          to: [body.testRecipient],
          subject: "MailSuite provider test",
          text: "Provider test from MailSuite admin.",
          html: "<p>Provider test from MailSuite admin.</p>",
        }, { sendEmailBinding: env.SEND_EMAIL });
        await repo.upsertProvider(db, { id: row.id, domainId: row.domainId, provider: row.provider, configEnc: row.configEnc, status: "verified", lastError: null });
        return json({ ok: true, providerMessageId: result.providerMessageId });
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        await repo.upsertProvider(db, { id: row.id, domainId: row.domainId, provider: row.provider, configEnc: row.configEnc, status: "error", lastError: message.slice(0, 500) });
        return apiError(`Test send failed: ${message}`, 400);
      }
    }

    if (body.config) {
      const merged = { ...config, ...body.config };
      const validation = await provider.validateConfig(merged as never);
      if (!validation.ok) return apiError(validation.errors.join(" "), 400);
      const configEnc = await encryptValue(JSON.stringify(merged), appSecret(env));
      const updated = await repo.upsertProvider(db, { id: row.id, domainId: row.domainId, provider: row.provider, configEnc, status: "unverified" });
      await repo.audit(db, admin.id, "provider.updated", "sending_provider", row.id);
      return json({ provider: updated, dnsRecords: provider.requiredDns(domain?.domain ?? "", merged as never) });
    }
    return apiError("Nothing to do");
  });
}

export async function DELETE(req: Request) {
  return withDb(async ({ db }) => {
    const admin = await requireApiAdmin(db, req);
    const id = new URL(req.url).searchParams.get("id");
    if (!id) return apiError("id required");
    await db.run("UPDATE domains SET sending_provider_id = NULL WHERE sending_provider_id = ?", id);
    await db.run("DELETE FROM sending_providers WHERE id = ?", id);
    await repo.audit(db, admin.id, "provider.deleted", "sending_provider", id);
    return json({ ok: true });
  });
}
