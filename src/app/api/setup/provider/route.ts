import { apiError, json, readJson, withDb } from "@/lib/api";
import { authorizeSetup } from "@/lib/setup-auth";
import { appSecret } from "@/lib/bindings";
import { encryptValue } from "@/lib/crypto";
import { getProvider } from "@/lib/email/providers";
import * as repo from "@/lib/repository";

export const dynamic = "force-dynamic";

/** Wizard step 5: configure + validate a sending provider for a domain, optionally send a test email. */
export async function POST(req: Request) {
  return withDb(async ({ db, env }) => {
    const body = await readJson<{
      token?: string; domainId: string; provider: string;
      config: Record<string, unknown>; testRecipient?: string;
    }>(req);
    await authorizeSetup(db, env, body.token);
    const domain = await repo.getDomain(db, body.domainId);
    if (!domain) return apiError("Domain not found", 404);
    const provider = getProvider(body.provider);
    if (!provider) return apiError("Unknown provider");
    const config = { ...(body.config ?? {}) } as Record<string, unknown>;
    if (body.provider === "resend" && !config.domain) config.domain = domain.domain;
    const validation = await provider.validateConfig(config as never);
    if (!validation.ok) return apiError(validation.errors.join(" "), 400);

    const configEnc = await encryptValue(JSON.stringify(config), appSecret(env));
    const existing = (await repo.listProviders(db, domain.id)).find((p) => p.provider === body.provider);
    const row = await repo.upsertProvider(db, {
      id: existing?.id, domainId: domain.id, provider: body.provider, configEnc, status: "unverified",
    });
    await repo.updateDomain(db, domain.id, { sendingProviderId: row.id });

    let test: { sent: boolean; error?: string; providerMessageId?: string } | null = null;
    if (body.testRecipient) {
      try {
        const result = await provider.send(config as never, {
          from: `setup@${domain.domain}`,
          fromName: "MailSuite setup",
          to: [body.testRecipient],
          subject: "MailSuite test email",
          text: "MailSuite sending is configured. This test email confirms the provider works.",
          html: "<p>MailSuite sending is configured. This test email confirms the provider works.</p>",
        }, { sendEmailBinding: env.SEND_EMAIL });
        test = { sent: true, providerMessageId: result.providerMessageId };
        await repo.upsertProvider(db, { id: row.id, domainId: domain.id, provider: body.provider, configEnc, status: "verified" });
      } catch (e) {
        test = { sent: false, error: e instanceof Error ? e.message : String(e) };
        await repo.upsertProvider(db, { id: row.id, domainId: domain.id, provider: body.provider, configEnc, status: "error", lastError: test.error });
      }
    }
    await repo.audit(db, null, "setup.provider_configured", "domain", domain.id, { provider: body.provider });
    return json({ ok: true, provider: row, test, dnsRecords: provider.requiredDns(domain.domain, config as never) });
  });
}
