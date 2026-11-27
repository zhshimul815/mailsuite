import { apiError, json, readJson, withDb } from "@/lib/api";
import { createSession, setSessionCookie } from "@/lib/auth";
import { hashToken, timingSafeEqual } from "@/lib/crypto";
import { appSecret } from "@/lib/bindings";
import * as repo from "@/lib/repository";

export const dynamic = "force-dynamic";

/** Accept an invite link: creates the account and signs the user in. */
export async function POST(req: Request) {
  return withDb(async ({ db, env }) => {
    const body = await readJson<{ token: string; name: string }>(req);
    if (!body.token) return apiError("Invite token missing", 400);
    const hash = await hashToken(`invite:${body.token}`, appSecret(env));
    const invite = await db.first<{ id: string; email: string; role: string; expires_at: number; accepted_at: number | null; token_hash: string }>(
      "SELECT * FROM invites WHERE token_hash = ?", hash,
    );
    if (!invite || !timingSafeEqual(invite.token_hash, hash) || invite.accepted_at || invite.expires_at < Date.now()) {
      return apiError("This invite link is invalid or expired", 400);
    }
    if (await repo.getUserByEmail(db, invite.email)) return apiError("An account with this email already exists. Sign in instead.", 409);
    const user = await repo.createUser(db, {
      email: invite.email,
      name: body.name?.trim() || invite.email.split("@")[0],
      role: invite.role as repo.Role,
    });
    await db.run("UPDATE invites SET accepted_at = ? WHERE id = ?", Date.now(), invite.id);
    const token = await createSession(db, user.id);
    await setSessionCookie(token);
    await repo.audit(db, user.id, "team.invite_accepted", "user", user.id);
    return json({ ok: true, user: { id: user.id, email: user.email } });
  });
}
