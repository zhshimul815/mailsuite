import { apiError, json, withDb } from "@/lib/api";
import { appSecret } from "@/lib/bindings";
import { decryptValue } from "@/lib/crypto";
import * as repo from "@/lib/repository";
import { parseResendEvent, verifyResendWebhook } from "@/lib/email/events";
import { applyDeliveryEvents } from "@/lib/delivery";

export const dynamic = "force-dynamic";

/** Resend delivery webhooks (Svix-signed). Secret comes from the provider config. */
export async function POST(req: Request) {
  return withDb(async ({ db, env }) => {
    const rawBody = await req.text();
    const providers = await repo.listProviders(db);
    const resend = providers.find((p) => p.provider === "resend");
    if (!resend) return apiError("No Resend provider configured", 404);
    const configJson = await decryptValue(resend.configEnc, appSecret(env));
    let secret = "";
    try {
      secret = (JSON.parse(configJson ?? "{}") as { webhookSecret?: string }).webhookSecret ?? "";
    } catch { /* ignore */ }
    if (secret) {
      const ok = await verifyResendWebhook({
        payload: rawBody,
        headers: {
          "svix-id": req.headers.get("svix-id") ?? undefined,
          "svix-timestamp": req.headers.get("svix-timestamp") ?? undefined,
          "svix-signature": req.headers.get("svix-signature") ?? undefined,
        },
        secret,
        nowMs: Date.now(),
      });
      if (!ok) return apiError("Invalid webhook signature", 401);
    }
    let payload: unknown;
    try { payload = JSON.parse(rawBody); } catch { return apiError("Invalid JSON", 400); }
    const event = parseResendEvent(payload);
    if (!event) return json({ ok: true, ignored: true });
    const applied = await applyDeliveryEvents(db, [event]);
    return json({ ok: true, applied });
  });
}
