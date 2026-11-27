import { apiError, json, readJson, withDb } from "@/lib/api";
import { authorizeSetup } from "@/lib/setup-auth";
import { CloudflareClient, getStoredCloudflareClient, saveCloudflareConnection } from "@/lib/cloudflare";
import * as repo from "@/lib/repository";

export const dynamic = "force-dynamic";

/** Wizard step 2: verify + store the Cloudflare API token, run the capability self-test. */
export async function POST(req: Request) {
  return withDb(async ({ db, env }) => {
    const body = await readJson<{ token?: string; apiToken: string }>(req);
    await authorizeSetup(db, env, body.token);
    if (!body.apiToken?.trim()) return apiError("Paste a Cloudflare API token");
    const client = new CloudflareClient(body.apiToken.trim());
    let verification: { id: string; status: string };
    try {
      verification = await client.verifyToken();
    } catch (e) {
      return apiError(`Cloudflare rejected the token: ${e instanceof Error ? e.message : String(e)}`, 400);
    }
    if (verification.status !== "active") {
      return apiError(`Token is not active (status: ${verification.status}). Create a token with the scopes listed in this step.`, 400);
    }
    const results = await client.selfTest();
    const zones = await client.listZones().catch(() => []);
    const accountId = zones[0]?.accountId ?? null;
    await saveCloudflareConnection(db, env, { token: body.apiToken.trim(), accountId, zones, selfTest: results });
    await repo.audit(db, null, "setup.cloudflare_connected");
    const capabilities: Record<string, boolean> = {};
    for (const r of results) capabilities[r.capability] = r.ok;
    return json({ ok: true, verification, capabilities, details: results, accountId, zones });
  });
}

export async function GET(req: Request) {
  return withDb(async ({ db, env }) => {
    const token = new URL(req.url).searchParams.get("token");
    await authorizeSetup(db, env, token);
    const stored = await getStoredCloudflareClient(db, env);
    if (!stored) return json({ connected: false, zones: [] });
    const zones = await stored.client.listZones().catch(() => []);
    return json({ connected: true, zones });
  });
}
