import { apiError, json, readJson, requireApiAdmin, withDb } from "@/lib/api";
import * as repo from "@/lib/repository";
import { appUrl } from "@/lib/bindings";
import { hashToken, randomHex, randomId } from "@/lib/crypto";
import { appSecret } from "@/lib/bindings";
import { pickSystemMailbox, sendSystemEmail } from "@/lib/mail-service";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withDb(async ({ db }) => {
    await requireApiAdmin(db, req);
    const users = await repo.listUsers(db);
    const invites = await db.all(
      "SELECT id, email, role, expires_at, created_at FROM invites WHERE accepted_at IS NULL AND expires_at > ? ORDER BY created_at DESC",
      Date.now(),
    );
    return json({ users, invites });
  });
}

/** Invite a team member by email (PLAN §7.2). */
export async function POST(req: Request) {
  return withDb(async ({ db, env }) => {
    const admin = await requireApiAdmin(db, req);
    const body = await readJson<{ email: string; role?: string }>(req);
    const email = (body.email ?? "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return apiError("Enter a valid email");
    if (await repo.getUserByEmail(db, email)) return apiError("That email already has an account", 409);
    const role = body.role === "admin" ? "admin" : "staff";
    const rawToken = randomHex(32);
    const id = randomId();
    const expiresAt = Date.now() + 7 * 24 * 3600 * 1000;
    await db.run(
      "INSERT INTO invites (id, email, role, token_hash, invited_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      id, email, role, await hashToken(`invite:${rawToken}`, appSecret(env)), admin.id, Date.now(), expiresAt,
    );
    const link = `${appUrl(env)}/invite/${rawToken}`;
    let emailed = false;
    for (const d of await repo.listDomains(db)) {
      const fromBox = await pickSystemMailbox(db, d.id);
      if (!fromBox) continue;
      const res = await sendSystemEmail(db, env, {
        fromMailbox: fromBox, to: email,
        subject: "You are invited to join the team mailbox",
        html: `<p>You have been invited as <strong>${role}</strong>.</p><p><a href="${link}">Accept the invite</a> — the link is valid for 7 days.</p>`,
        text: `You have been invited as ${role}. Accept: ${link} (valid 7 days).`,
      });
      if (res.ok) { emailed = true; break; }
    }
    await repo.audit(db, admin.id, "team.invited", "invite", id, { email, role });
    return json({ ok: true, invite: { id, email, role }, emailed, link: emailed ? undefined : link });
  });
}

export async function PATCH(req: Request) {
  return withDb(async ({ db }) => {
    const admin = await requireApiAdmin(db, req);
    const body = await readJson<{ id: string; role?: repo.Role; status?: string; name?: string }>(req);
    const target = await repo.getUserById(db, body.id);
    if (!target) return apiError("User not found", 404);
    if (target.role === "owner" && admin.role !== "owner") return apiError("Only the owner can change the owner's account", 403);
    await repo.updateUser(db, body.id, {
      role: target.role === "owner" ? undefined : body.role,
      status: body.status, name: body.name,
    });
    await repo.audit(db, admin.id, "team.user_updated", "user", body.id, body);
    return json({ ok: true });
  });
}

export async function DELETE(req: Request) {
  return withDb(async ({ db }) => {
    const admin = await requireApiAdmin(db, req);
    const id = new URL(req.url).searchParams.get("id");
    if (!id) return apiError("id required");
    const target = await repo.getUserById(db, id);
    if (!target) return apiError("User not found", 404);
    if (target.role === "owner") return apiError("The owner account cannot be removed", 400);
    await db.run("DELETE FROM mailbox_members WHERE user_id = ?", id);
    await db.run("DELETE FROM sessions WHERE user_id = ?", id);
    await repo.updateUser(db, id, { status: "disabled" });
    await repo.audit(db, admin.id, "team.user_disabled", "user", id);
    return json({ ok: true });
  });
}
