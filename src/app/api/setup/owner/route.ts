import { apiError, json, readJson, withDb } from "@/lib/api";
import { createSession, setSessionCookie } from "@/lib/auth";
import { authorizeSetup } from "@/lib/setup-auth";
import * as repo from "@/lib/repository";

export const dynamic = "force-dynamic";

/** Wizard step 1: create workspace + owner account, sign the owner in. */
export async function POST(req: Request) {
  return withDb(async ({ db, env }) => {
    const body = await readJson<{ token?: string; name: string; email: string; workspaceName?: string }>(req);
    await authorizeSetup(db, env, body.token);
    if ((await repo.listUsers(db)).length > 0) return apiError("Setup already completed. Sign in instead.", 409);
    const email = (body.email ?? "").trim().toLowerCase();
    if (!body.name?.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return apiError("Name and a valid email are required");
    }
    await repo.ensureWorkspace(db, body.workspaceName?.trim() || "My workspace");
    const user = await repo.createUser(db, { email, name: body.name.trim(), role: "owner" });
    await repo.audit(db, user.id, "setup.owner_created", "user", user.id);
    const token = await createSession(db, user.id);
    await setSessionCookie(token);
    return json({ ok: true, user: { id: user.id, email: user.email, name: user.name } });
  });
}
