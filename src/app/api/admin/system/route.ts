import { apiError, json, readJson, requireApiAdmin, withDb } from "@/lib/api";
import * as repo from "@/lib/repository";
import { randomId } from "@/lib/crypto";

export const dynamic = "force-dynamic";

/** System page data (PLAN §4.1): queues, failed jobs, storage, suppressions, tokens, webhooks. */
export async function GET() {
  return withDb(async ({ db, env }) => {
    await requireApiAdmin(db);
    const failedJobs = await db.all("SELECT * FROM failed_jobs ORDER BY created_at DESC LIMIT 50");
    const suppressions = await repo.listSuppressions(db);
    const storage = {
      messages: (await db.first<{ c: number; s: number }>("SELECT COUNT(*) AS c, COALESCE(SUM(size_bytes),0) AS s FROM messages")) ?? { c: 0, s: 0 },
      attachments: (await db.first<{ c: number; s: number }>("SELECT COUNT(*) AS c, COALESCE(SUM(size_bytes),0) AS s FROM attachments")) ?? { c: 0, s: 0 },
    };
    const tokens = await db.all(
      `SELECT t.id, t.name, t.last_used_at, t.created_at, u.email AS user_email FROM api_tokens t
       JOIN users u ON u.id = t.user_id ORDER BY t.created_at DESC LIMIT 50`,
    );
    const webhooks = await db.all("SELECT id, url, events, enabled, created_at FROM webhooks ORDER BY created_at DESC");
    const bindings = {
      DB: Boolean(env.DB), FILES: Boolean(env.FILES),
      INBOUND_QUEUE: Boolean(env.INBOUND_QUEUE), OUTBOUND_QUEUE: Boolean(env.OUTBOUND_QUEUE),
      REMINDERS_QUEUE: Boolean(env.REMINDERS_QUEUE), SEND_EMAIL: Boolean(env.SEND_EMAIL),
      APP_SECRET: Boolean(env.APP_SECRET), SETUP_TOKEN: Boolean(env.SETUP_TOKEN),
    };
    return json({ failedJobs, suppressions, storage, tokens, webhooks, bindings });
  });
}

export async function POST(req: Request) {
  return withDb(async ({ db }) => {
    const admin = await requireApiAdmin(db);
    const body = await readJson<{
      action: string; id?: string; email?: string; domainId?: string;
      url?: string; events?: string[]; name?: string;
    }>(req);
    switch (body.action) {
      case "suppression.remove": {
        if (!body.id) return apiError("id required");
        await db.run("DELETE FROM suppressions WHERE id = ?", body.id);
        return json({ ok: true });
      }
      case "failed_job.delete": {
        if (!body.id) return apiError("id required");
        await db.run("DELETE FROM failed_jobs WHERE id = ?", body.id);
        return json({ ok: true });
      }
      case "webhook.create": {
        if (!body.url) return apiError("url required");
        const id = randomId();
        const { encryptValue } = await import("@/lib/crypto");
        const { getEnv } = await import("@/lib/bindings");
        const { appSecret } = await import("@/lib/bindings");
        const secret = randomId() + randomId();
        const secretEnc = await encryptValue(secret, appSecret(await getEnv()));
        await db.run(
          "INSERT INTO webhooks (id, url, events, secret_enc, enabled, created_at) VALUES (?, ?, ?, ?, 1, ?)",
          id, body.url, JSON.stringify(body.events ?? ["mail.received"]), secretEnc, Date.now(),
        );
        return json({ ok: true, id, secret }); // shown once
      }
      case "webhook.delete": {
        if (!body.id) return apiError("id required");
        await db.run("DELETE FROM webhook_deliveries WHERE webhook_id = ?", body.id);
        await db.run("DELETE FROM webhooks WHERE id = ?", body.id);
        return json({ ok: true });
      }
      case "token.revoke": {
        if (!body.id) return apiError("id required");
        await db.run("DELETE FROM api_tokens WHERE id = ?", body.id);
        return json({ ok: true });
      }
      case "export": {
        // Settings + team + mailboxes + domains export (no secrets, no message bodies).
        const data = {
          exportedAt: new Date().toISOString(),
          domains: await repo.listDomains(db),
          mailboxes: await db.all("SELECT id, domain_id, local_part, address, display_name, kind, status, quota_mb FROM mailboxes"),
          users: (await repo.listUsers(db)).map((u) => ({ id: u.id, email: u.email, name: u.name, role: u.role, status: u.status })),
          eventTypes: await db.all("SELECT * FROM event_types"),
        };
        await repo.audit(db, admin.id, "system.export");
        return json({ export: data });
      }
      default:
        return apiError("Unknown action");
    }
  });
}
