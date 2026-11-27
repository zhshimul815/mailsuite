import { apiError, json, readJson, withDb } from "@/lib/api";
import { authorizeSetup } from "@/lib/setup-auth";
import { getStoredCloudflareClient } from "@/lib/cloudflare";
import * as repo from "@/lib/repository";

export const dynamic = "force-dynamic";

/** Wizard step 3: add a domain (must exist as a zone in the connected Cloudflare account). */
export async function POST(req: Request) {
  return withDb(async ({ db, env }) => {
    const body = await readJson<{ token?: string; domain: string }>(req);
    await authorizeSetup(db, env, body.token);
    const name = (body.domain ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(name)) return apiError("Enter a domain like example.com");
    const stored = await getStoredCloudflareClient(db, env);
    if (!stored) return apiError("Connect Cloudflare first", 409);
    const zones = await stored.client.listZones();
    const zone = zones.find((z) => z.name === name);
    if (!zone) {
      return apiError(`Zone ${name} not found in this Cloudflare account. Add the domain to Cloudflare first (free plan is fine).`, 404);
    }
    const existing = await repo.getDomainByName(db, name);
    if (existing) return json({ ok: true, domain: existing, zoneId: zone.id, already: true });
    const domain = await repo.createDomain(db, name, zone.id);
    await repo.audit(db, null, "setup.domain_added", "domain", domain.id, { domain: name });
    return json({ ok: true, domain, zoneId: zone.id });
  });
}
