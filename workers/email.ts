/**
 * Email Worker (PLAN §5.1): receives Cloudflare Email Routing mail,
 * stores the raw message in R2, and enqueues processing on the main app.
 * Deliberately tiny: the Email Worker CPU budget is small.
 */
interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

import type { MailSuiteEnv } from "../src/lib/bindings";
import { storeRawInbound } from "../src/lib/mail-service";

interface ForwardableEmailMessage {
  readonly from: string;
  readonly to: string;
  readonly raw: ReadableStream;
  setReject(reason: string): void;
}

export default {
  async email(message: ForwardableEmailMessage, env: MailSuiteEnv, ctx: ExecutionContext) {
    try {
      const raw = new Uint8Array(await new Response(message.raw).arrayBuffer());
      if (!env.FILES) {
        message.setReject("MailSuite storage is not configured");
        return;
      }
      const key = await storeRawInbound(env.FILES, raw, message.to);
      const job = {
        kind: "inbound" as const,
        job: { r2Key: key, envelopeFrom: message.from, envelopeTo: message.to, receivedAt: Date.now() },
      };
      if (env.INBOUND_QUEUE) {
        await env.INBOUND_QUEUE.send(job);
      } else {
        // Fallback: process inline (small messages only; queue is the norm).
        const { getDb } = await import("../src/lib/db");
        const { processInbound } = await import("../src/lib/mail-service");
        const db = await getDb(env);
        ctx.waitUntil(processInbound(db, env, job.job));
      }
    } catch {
      message.setReject("MailSuite could not accept this message");
    }
  },
};
