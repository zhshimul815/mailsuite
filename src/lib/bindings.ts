/**
 * Cloudflare bindings access (PushKit pattern).
 * Production: OpenNext getCloudflareContext(). Local next dev: process env only,
 * in which case DB-backed APIs return a configuration error.
 */

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<unknown[]>;
}

export interface R2ObjectLike {
  body: ReadableStream;
  httpMetadata?: { contentType?: string };
  size?: number;
}

export interface R2BucketLike {
  put(
    key: string,
    value: ArrayBuffer | Uint8Array | string | ReadableStream,
    options?: { httpMetadata?: { contentType?: string }; customMetadata?: Record<string, string> },
  ): Promise<unknown>;
  get(key: string): Promise<R2ObjectLike | null>;
  delete(key: string | string[]): Promise<void>;
}

export interface QueueLike {
  send(message: unknown, options?: { delaySeconds?: number }): Promise<void>;
  sendBatch(messages: { body: unknown; delaySeconds?: number }[]): Promise<void>;
}

export interface SendEmailBinding {
  send(message: Record<string, unknown>): Promise<{ messageId: string }>;
}

export interface MailSuiteEnv {
  DB?: D1DatabaseLike;
  FILES?: R2BucketLike;
  INBOUND_QUEUE?: QueueLike;
  OUTBOUND_QUEUE?: QueueLike;
  REMINDERS_QUEUE?: QueueLike;
  SEND_EMAIL?: SendEmailBinding;
  APP_SECRET?: string;
  SETUP_TOKEN?: string;
  RECOVERY_MODE?: string;
  NEXT_PUBLIC_APP_URL?: string;
  APP_NAME?: string;
}

export async function getEnv(): Promise<MailSuiteEnv> {
  try {
    const mod = (await import("@opennextjs/cloudflare")) as {
      getCloudflareContext: (opts?: { async?: boolean }) => Promise<{ env: MailSuiteEnv }>;
    };
    const ctx = await mod.getCloudflareContext({ async: true });
    if (ctx?.env) return { ...envFromProcess(), ...ctx.env };
  } catch {
    // Not on Cloudflare — fall through.
  }
  return envFromProcess();
}

function envFromProcess(): MailSuiteEnv {
  return {
    APP_SECRET: process.env.APP_SECRET,
    SETUP_TOKEN: process.env.SETUP_TOKEN,
    RECOVERY_MODE: process.env.RECOVERY_MODE,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
    APP_NAME: process.env.APP_NAME,
  };
}

export function appUrl(env: MailSuiteEnv): string {
  return (env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

export function appSecret(env: MailSuiteEnv): string {
  return env.APP_SECRET ?? "dev-only-secret-change-me";
}
