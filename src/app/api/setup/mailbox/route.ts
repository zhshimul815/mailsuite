import { apiError, json, readJson, withDb } from "@/lib/api";
import { authorizeSetup } from "@/lib/setup-auth";
import { getStoredCloudflareClient, EMAIL_WORKER_NAME } from "@/lib/cloudflare";
import * as repo from "@/lib/repository";

export const dynamic = "force-dynamic";

/** Wizard step 6: create a mailbox and its Email Routing address rule. */
export async function POST(req: Request) {
  return withDb(async ({ db, env }) => {
    const body = await readJson<{
      token?: string; domainId: string; localPart: string; displayName?: string; userId?: string;
    }>(req);
    const authz = await authorizeSetup(db, env, body.token);
    const domain = await repo.getDomain(db, body.domainId);
    if (!domain) return apiError("Domain not found", 404);
    const localPart = (body.localPart ?? "").trim().toLowerCase();
    if (!/^[a-z0-9._-]+$/.test(localPart)) return apiError("Mailbox name may contain letters, numbers, dot, dash, underscore");
    const address = `${localPart}@${domain.domain}`;
    if (await repo.getMailboxByAddress(db, address)) return apiError("That mailbox already exists", 409);
    const mailbox = await repo.createMailbox(db, {
      domainId: domain.id, localPart, displayName: body.displayName?.trim() || undefined,
    });
    let userId = body.userId ?? null;
    if (!userId) {
      const owner = (await repo.listUsers(db)).find((u) => u.role === "owner");
      userId = owner?.id ?? null;
    }
    if (userId) await repo.setMailboxMember(db, mailbox.id, userId, "full");
    let ruleCreated = false;
    if (domain.zoneId) {
      const stored = await getStoredCloudflareClient(db, env);
      if (stored) {
        try {
          await stored.client.ensureAddressRule(domain.zoneId, address, EMAIL_WORKER_NAME);
          ruleCreated = true;
        } catch { /* surfaced in the domain DNS panel */ }
      }
    }
    await repo.audit(db, userId, "mailbox.created", "mailbox", mailbox.id, { address, via: authz.via });
    return json({ ok: true, mailbox, ruleCreated });
  });
}
