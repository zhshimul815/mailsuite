/**
 * Test SqlDb adapter over node:sqlite + an in-memory R2 fake.
 * Lets the smoke tests run the real repository / mail-service / booking
 * code against the real migration SQL without Wrangler.
 */
// @ts-expect-error - node:sqlite types are not in @types/node for this toolchain
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SqlDb } from "../../src/lib/db";

export function createSqliteDb(): SqlDb {
  const raw = new DatabaseSync(":memory:");
  const sql = readFileSync(join(process.cwd(), "migrations", "0001_initial.sql"), "utf8");
  raw.exec(sql);
  const db: SqlDb = {
    async all<T>(query: string, ...params: unknown[]) {
      return raw.prepare(query).all(...(params as never[])) as T[];
    },
    async first<T>(query: string, ...params: unknown[]) {
      const row = raw.prepare(query).get(...(params as never[]));
      return (row as T) ?? null;
    },
    async run(query: string, ...params: unknown[]) {
      const res = raw.prepare(query).run(...(params as never[]));
      return { changes: Number(res.changes) };
    },
    async batch(statements) {
      raw.exec("BEGIN");
      try {
        for (const st of statements) raw.prepare(st.sql).run(...((st.params ?? []) as never[]));
        raw.exec("COMMIT");
      } catch (e) {
        raw.exec("ROLLBACK");
        throw e;
      }
    },
  };
  return db;
}

export class FakeR2 {
  store = new Map<string, Uint8Array>();
  async put(key: string, value: Uint8Array | ArrayBuffer | string) {
    const bytes = typeof value === "string" ? new TextEncoder().encode(value) : new Uint8Array(value as ArrayBuffer);
    this.store.set(key, bytes);
    return {};
  }
  async get(key: string) {
    const bytes = this.store.get(key);
    if (!bytes) return null;
    return { body: bytes, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
  }
  async delete(key: string) {
    this.store.delete(key);
  }
}
