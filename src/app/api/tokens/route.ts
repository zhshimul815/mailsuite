import { apiError, json, readJson, requireApiUser, withDb } from "@/lib/api";
import { hashToken, randomHex, randomId } from "@/lib/crypto";
import { appSecret } from "@/lib/bindings";

export const dynamic = "force-dynamic";

/** Personal API tokens (PLAN §13.2). The raw token is returned once, at creation. */
export async function GET(req: Request) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db, req);
    const tokens = await db.all(
      "SELECT id, name, last_used_at, created_at FROM api_tokens WHERE user_id = ? ORDER BY created_at DESC",
      user.id,
    );
    return json({ tokens });
  });
}

export async function POST(req: Request) {
  return withDb(async ({ db, env }) => {
    const user = await requireApiUser(db, req);
    const body = await readJson<{ name: string }>(req);
    if (!body.name?.trim()) return apiError("Token name required");
    const token = `mst_${randomHex(24)}`;
    await db.run(
      "INSERT INTO api_tokens (id, user_id, name, token_hash, created_at) VALUES (?, ?, ?, ?, ?)",
      randomId(), user.id, body.name.trim(), await hashToken(`api:${token}`, appSecret(env)), Date.now(),
    );
    return json({ token });
  });
}

export async function DELETE(req: Request) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db, req);
    const id = new URL(req.url).searchParams.get("id");
    if (!id) return apiError("id required");
    await db.run("DELETE FROM api_tokens WHERE id = ? AND user_id = ?", id, user.id);
    return json({ ok: true });
  });
}
