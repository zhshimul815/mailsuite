/**
 * Cloudflare API client + one-click automation (PLAN §6).
 * All calls use the operator's scoped API token. No dashboard steps after the paste.
 */

export interface CfZone { id: string; name: string; status: string; accountId: string | null }

export interface DnsRecordInput {
  type: string; // MX | TXT | CNAME
  name: string; // FQDN or '@'
  content: string;
  priority?: number;
  ttl?: number;
  purpose: string;
}

export interface DnsRecord extends DnsRecordInput {
  id: string;
}

const API = "https://api.cloudflare.com/client/v4";

export class CloudflareApiError extends Error {
  constructor(public status: number, message: string, public errors?: unknown) {
    super(message);
  }
}

export class CloudflareClient {
  constructor(private token: string, private fetchFn: typeof fetch = fetch) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchFn(`${API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = (await res.json().catch(() => null)) as {
      success?: boolean; result?: T; errors?: { message: string }[];
    } | null;
    if (!res.ok || !json?.success) {
      const msg = json?.errors?.map((e) => e.message).join("; ") || `Cloudflare API ${res.status}`;
      throw new CloudflareApiError(res.status, msg, json?.errors);
    }
    return json.result as T;
  }

  async verifyToken(): Promise<{ id: string; status: string }> {
    return this.call("GET", "/user/tokens/verify");
  }

  async listZones(): Promise<CfZone[]> {
    const zones = await this.call<{ id: string; name: string; status: string; account?: { id: string } }[]>(
      "GET", "/zones?per_page=50",
    );
    return zones.map((z) => ({ id: z.id, name: z.name, status: z.status, accountId: z.account?.id ?? null }));
  }

  async listDnsRecords(zoneId: string, name?: string): Promise<DnsRecord[]> {
    const q = name ? `?name=${encodeURIComponent(name)}&per_page=100` : "?per_page=100";
    const rows = await this.call<{ id: string; type: string; name: string; content: string; priority?: number }[]>(
      "GET", `/zones/${zoneId}/dns_records${q}`,
    );
    return rows.map((r) => ({ id: r.id, type: r.type, name: r.name, content: r.content, priority: r.priority, purpose: "existing" }));
  }

  async createDnsRecord(zoneId: string, rec: DnsRecordInput): Promise<DnsRecord> {
    const created = await this.call<{ id: string }>("POST", `/zones/${zoneId}/dns_records`, {
      type: rec.type,
      name: rec.name,
      content: rec.content,
      priority: rec.priority,
      ttl: rec.ttl ?? 1,
      proxied: false,
    });
    return { ...rec, id: created.id };
  }

  async deleteDnsRecord(zoneId: string, recordId: string): Promise<void> {
    await this.call("DELETE", `/zones/${zoneId}/dns_records/${recordId}`);
  }

  /** Idempotent upsert: create unless an identical record exists. Returns the record + created flag. */
  async ensureDnsRecord(zoneId: string, rec: DnsRecordInput): Promise<{ record: DnsRecord; created: boolean }> {
    const existing = await this.listDnsRecords(zoneId, rec.name === "@" ? undefined : rec.name);
    const match = existing.find(
      (r) => r.type === rec.type && normalizeContent(r.content) === normalizeContent(rec.content),
    );
    if (match) return { record: match, created: false };
    const record = await this.createDnsRecord(zoneId, rec);
    return { record, created: true };
  }

  async getRoutingSettings(zoneId: string): Promise<{ enabled: boolean; status: string }> {
    const r = await this.call<{ enabled: boolean; status: string }>(
      "GET", `/zones/${zoneId}/email/routing/settings`,
    );
    return { enabled: !!r.enabled, status: r.status ?? "unknown" };
  }

  async enableRouting(zoneId: string): Promise<void> {
    await this.call("PUT", `/zones/${zoneId}/email/routing/settings`, { enabled: true });
  }

  async listRoutingRules(zoneId: string): Promise<{ id: string; name: string; enabled: boolean; matchers: unknown; actions: unknown }[]> {
    const r = await this.call<{ rules?: { id: string; name: string; enabled: boolean; matchers: unknown; actions: unknown }[] } | { id: string }[]>(
      "GET", `/zones/${zoneId}/email/routing/rules`,
    );
    const rules = Array.isArray(r) ? r : (r.rules ?? []);
    return rules as { id: string; name: string; enabled: boolean; matchers: unknown; actions: unknown }[];
  }

  /** Create (or update) a rule routing one address to the Email Worker. */
  async ensureAddressRule(zoneId: string, address: string, workerName: string): Promise<{ id: string; created: boolean }> {
    const rules = await this.listRoutingRules(zoneId).catch(() => []);
    const existing = rules.find((rule) => {
      const m = JSON.stringify(rule.matchers ?? "");
      return m.includes(address.toLowerCase());
    });
    if (existing) return { id: existing.id, created: false };
    const created = await this.call<{ id: string }>("POST", `/zones/${zoneId}/email/routing/rules`, {
      name: `MailSuite: ${address}`,
      enabled: true,
      matchers: [{ type: "literal", field: "to", value: address.toLowerCase() }],
      actions: [{ type: "worker", value: [workerName] }],
    });
    return { id: created.id, created: true };
  }

  async setCatchAllRule(zoneId: string, workerName: string, enabled: boolean): Promise<void> {
    await this.call("PUT", `/zones/${zoneId}/email/routing/rules/catch_all`, {
      name: "MailSuite catch-all",
      enabled,
      matchers: [{ type: "all" }],
      actions: [{ type: "worker", value: [workerName] }],
    });
  }

  async listWorkerScripts(accountId: string): Promise<string[]> {
    const rows = await this.call<{ id: string }[]>("GET", `/accounts/${accountId}/workers/scripts`);
    return rows.map((r) => r.id);
  }

  /**
   * Permission self-test (PLAN §6.1). Each capability is reported separately
   * so the wizard can name the exact missing scope.
   */
  async selfTest(): Promise<{ capability: string; ok: boolean; detail: string }[]> {
    const out: { capability: string; ok: boolean; detail: string }[] = [];
    let zones: CfZone[] = [];
    try {
      await this.verifyToken();
      out.push({ capability: "token", ok: true, detail: "Token is valid" });
    } catch (e) {
      out.push({ capability: "token", ok: false, detail: errMsg(e) });
      return out;
    }
    try {
      zones = await this.listZones();
      out.push({ capability: "zones", ok: true, detail: `${zones.length} zone(s) visible — Zone:Read works` });
    } catch (e) {
      out.push({ capability: "zones", ok: false, detail: `Zone:Read missing or failed: ${errMsg(e)}` });
      return out;
    }
    const zone = zones[0];
    if (!zone) {
      out.push({ capability: "dns", ok: false, detail: "No zones in this account. Add the domain to Cloudflare first." });
      return out;
    }
    try {
      await this.listDnsRecords(zone.id);
      out.push({ capability: "dns", ok: true, detail: "DNS records readable — DNS:Edit includes read" });
    } catch (e) {
      out.push({ capability: "dns", ok: false, detail: `DNS:Edit missing: ${errMsg(e)}` });
    }
    try {
      await this.getRoutingSettings(zone.id);
      out.push({ capability: "routing", ok: true, detail: "Email Routing settings readable" });
    } catch (e) {
      out.push({ capability: "routing", ok: false, detail: `Email Routing Rules:Edit missing: ${errMsg(e)}` });
    }
    if (zone.accountId) {
      try {
        await this.listWorkerScripts(zone.accountId);
        out.push({ capability: "workers", ok: true, detail: "Worker scripts readable" });
      } catch (e) {
        out.push({ capability: "workers", ok: false, detail: `Workers Scripts:Edit missing: ${errMsg(e)}` });
      }
    }
    return out;
  }
}

/* ---------- stored connection (setup wizard / admin) ---------- */

import { appSecret, type MailSuiteEnv } from "./bindings";
import { decryptValue, encryptValue } from "./crypto";
import type { SqlDb } from "./db";

/** Read the stored Cloudflare token (cf_connection table) and build a client. */
export async function getStoredCloudflareClient(
  db: SqlDb,
  env: MailSuiteEnv,
): Promise<{ client: CloudflareClient; accountId: string | null } | null> {
  const row = await db.first<{ token_enc: string; account_id: string | null }>(
    "SELECT token_enc, account_id FROM cf_connection ORDER BY updated_at DESC LIMIT 1",
  );
  if (!row) return null;
  const token = await decryptValue(row.token_enc, appSecret(env));
  if (!token) return null;
  return { client: new CloudflareClient(token), accountId: row.account_id };
}

export async function saveCloudflareConnection(
  db: SqlDb,
  env: MailSuiteEnv,
  input: { token: string; accountId: string | null; zones: unknown; selfTest: unknown },
): Promise<void> {
  const enc = await encryptValue(input.token, appSecret(env));
  await db.run("DELETE FROM cf_connection");
  await db.run(
    "INSERT INTO cf_connection (id, account_id, token_enc, token_last4, zones_cache, selftest, updated_at) VALUES ('main', ?, ?, ?, ?, ?, ?)",
    input.accountId, enc, input.token.slice(-4),
    JSON.stringify(input.zones), JSON.stringify(input.selfTest), Date.now(),
  );
}

function normalizeContent(c: string): string {
  return c.replace(/^"|"$/g, "").trim().toLowerCase();
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/* ---------- DNS plan for a domain ---------- */

export const EMAIL_WORKER_NAME = "mailsuite-email";

export function routingDnsRecords(domain: string): DnsRecordInput[] {
  return [
    { type: "MX", name: domain, content: "route1.mx.cloudflare.net", priority: 97, purpose: "routing-mx" },
    { type: "MX", name: domain, content: "route2.mx.cloudflare.net", priority: 33, purpose: "routing-mx" },
    { type: "MX", name: domain, content: "route3.mx.cloudflare.net", priority: 12, purpose: "routing-mx" },
    { type: "TXT", name: domain, content: "v=spf1 include:_spf.mx.cloudflare.net ~all", purpose: "spf" },
  ];
}

export function dmarcRecord(domain: string): DnsRecordInput {
  return {
    type: "TXT",
    name: `_dmarc.${domain}`,
    content: `v=DMARC1; p=none; rua=mailto:dmarc@${domain}`,
    purpose: "dmarc",
  };
}

/** Merge a provider SPF include into an existing SPF string (single-record rule). */
export function mergeSpf(existing: string | null, include: string): string {
  const base = existing?.trim() || "v=spf1 ~all";
  if (!base.startsWith("v=spf1")) return `v=spf1 include:${include} ~all`;
  if (base.includes(`include:${include}`)) return base;
  return base.replace(/\s*[~\-?+]all\s*$/, ` include:${include} ~all`);
}
