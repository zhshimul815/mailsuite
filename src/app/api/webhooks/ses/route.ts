import { apiError, json, withDb } from "@/lib/api";
import { parseSesNotification, verifySnsMessage, type SnsMessage } from "@/lib/email/events";
import { applyDeliveryEvents } from "@/lib/delivery";

export const dynamic = "force-dynamic";

/**
 * SES notifications via SNS. Handles the SNS SubscriptionConfirmation
 * handshake and Notification messages (Delivery / Bounce / Complaint).
 * Point the SES configuration set's SNS topic at this URL.
 */
export async function POST(req: Request) {
  return withDb(async ({ db }) => {
    const rawBody = await req.text();
    let msg: SnsMessage;
    try {
      msg = JSON.parse(rawBody) as SnsMessage;
    } catch {
      return apiError("Invalid JSON", 400);
    }
    const verification = await verifySnsMessage(msg).catch(() => ({ ok: false, error: "verify failed" }));
    if (!verification.ok) return apiError(`Invalid SNS signature: ${verification.error ?? "unknown"}`, 401);
    if (msg.Type === "SubscriptionConfirmation" && msg.SubscribeURL) {
      await fetch(msg.SubscribeURL).catch(() => undefined);
      return json({ ok: true, subscribed: true });
    }
    if (msg.Type === "Notification" && msg.Message) {
      const events = parseSesNotification(msg);
      const applied = await applyDeliveryEvents(db, events);
      return json({ ok: true, applied });
    }
    return json({ ok: true, ignored: true });
  });
}
