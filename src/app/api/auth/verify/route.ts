import { apiError, json, readJson, withDb } from "@/lib/api";
import { createSession, normalizeEmail, setSessionCookie, verifyMagic, verifyOtp } from "@/lib/auth";
import { getUserByEmail } from "@/lib/repository";
import * as repo from "@/lib/repository";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return withDb(async ({ db }) => {
    const body = await readJson<{ email?: string; code?: string; token?: string }>(req);
    let email: string | null = null;
    if (body.token) {
      email = await verifyMagic(db, body.token);
    } else if (body.email && body.code) {
      const clean = normalizeEmail(body.email);
      if (clean && (await verifyOtp(db, clean, body.code.trim()))) email = clean;
    }
    if (!email) return apiError("Invalid or expired code", 401);
    const user = await getUserByEmail(db, email);
    if (!user || user.status !== "active") return apiError("Account not found or disabled", 401);
    await repo.updateUser(db, user.id, { lastLoginAt: Date.now() });
    const token = await createSession(db, user.id);
    await setSessionCookie(token);
    return json({ ok: true });
  });
}
