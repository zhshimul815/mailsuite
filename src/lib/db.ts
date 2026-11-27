import { getEnv, type D1DatabaseLike, type MailSuiteEnv } from "./bindings";

export type Row = Record<string, unknown>;

/** Minimal SQL interface implemented by the D1 adapter (and test adapters). */
export interface SqlDb {
  all<T = Row>(sql: string, ...params: unknown[]): Promise<T[]>;
  first<T = Row>(sql: string, ...params: unknown[]): Promise<T | null>;
  run(sql: string, ...params: unknown[]): Promise<{ changes: number }>;
  batch(statements: { sql: string; params?: unknown[] }[]): Promise<void>;
}

export class D1SqlDb implements SqlDb {
  constructor(private db: D1DatabaseLike) {}

  async all<T = Row>(sql: string, ...params: unknown[]): Promise<T[]> {
    const res = await this.db.prepare(sql).bind(...params).all<T>();
    return res.results;
  }

  async first<T = Row>(sql: string, ...params: unknown[]): Promise<T | null> {
    return this.db.prepare(sql).bind(...params).first<T>();
  }

  async run(sql: string, ...params: unknown[]): Promise<{ changes: number }> {
    const res = await this.db.prepare(sql).bind(...params).run();
    return { changes: res.meta?.changes ?? 0 };
  }

  async batch(statements: { sql: string; params?: unknown[] }[]): Promise<void> {
    await this.db.batch(statements.map((s) => this.db.prepare(s.sql).bind(...(s.params ?? []))));
  }
}

export class DbNotConfiguredError extends Error {
  constructor() {
    super("Database binding DB is not configured. Deploy on Cloudflare with the D1 binding, or run wrangler dev.");
    this.name = "DbNotConfiguredError";
  }
}

export async function getDb(env?: MailSuiteEnv): Promise<SqlDb> {
  const e = env ?? (await getEnv());
  if (!e.DB) throw new DbNotConfiguredError();
  return new D1SqlDb(e.DB);
}

/* Row coercion helpers */
export const s = (v: unknown): string => (v == null ? "" : String(v));
export const sn = (v: unknown): string | null => (v == null ? null : String(v));
export const n = (v: unknown): number => (v == null ? 0 : Number(v));
export const nn = (v: unknown): number | null => (v == null ? null : Number(v));
export const b = (v: unknown): boolean => Number(v ?? 0) !== 0;
export function parseJson<T>(v: unknown, fallback: T): T {
  if (v == null) return fallback;
  try {
    return JSON.parse(String(v)) as T;
  } catch {
    return fallback;
  }
}
