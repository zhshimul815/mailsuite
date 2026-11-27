import { apiError, json, readJson, requireApiUser, withDb } from "@/lib/api";
import * as repo from "@/lib/repository";
import { randomId } from "@/lib/crypto";

export const dynamic = "force-dynamic";

/** Filters + address rules for a mailbox (PLAN §5.8). */
export async function GET(req: Request) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db, req);
    const mailboxId = new URL(req.url).searchParams.get("mailboxId");
    if (!mailboxId) return apiError("mailboxId required");
    if (!(await repo.userMailboxAccess(db, user.id, mailboxId))) return apiError("Mailbox access denied", 403);
    return json({
      filters: await repo.listFilters(db, mailboxId),
      rules: await repo.listAddressRules(db, mailboxId),
    });
  });
}

export async function POST(req: Request) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db, req);
    const body = await readJson<{
      mailboxId: string; type: "filter" | "rule";
      match?: Record<string, unknown>; actions?: Record<string, unknown>;
      kind?: "allow" | "block"; address?: string; enabled?: boolean;
    }>(req);
    if (!(await repo.userMailboxAccess(db, user.id, body.mailboxId))) return apiError("Mailbox access denied", 403);
    if (body.type === "filter") {
      const id = randomId();
      const count = await db.first<{ c: number }>("SELECT COUNT(*) AS c FROM filters WHERE mailbox_id = ?", body.mailboxId);
      await db.run(
        "INSERT INTO filters (id, mailbox_id, priority, match_json, actions_json, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        id, body.mailboxId, 100 + (count?.c ?? 0), JSON.stringify(body.match ?? {}),
        JSON.stringify(body.actions ?? {}), body.enabled === false ? 0 : 1, Date.now(),
      );
      return json({ filter: { id } });
    }
    if (!body.address) return apiError("address required");
    const id = randomId();
    await db.run(
      "INSERT INTO address_rules (id, mailbox_id, address, kind, created_at) VALUES (?, ?, ?, ?, ?)",
      id, body.mailboxId, body.address.trim().toLowerCase(), body.kind ?? "block", Date.now(),
    );
    return json({ rule: { id } });
  });
}

export async function DELETE(req: Request) {
  return withDb(async ({ db }) => {
    await requireApiUser(db, req);
    const url = new URL(req.url);
    const type = url.searchParams.get("type");
    const id = url.searchParams.get("id");
    if (!id) return apiError("id required");
    if (type === "filter") await db.run("DELETE FROM filters WHERE id = ?", id);
    else await db.run("DELETE FROM address_rules WHERE id = ?", id);
    return json({ ok: true });
  });
}
