import { apiError, json, readJson, withDb } from "@/lib/api";
import { createOtp, loginUrl, normalizeEmail } from "@/lib/auth";
import { getUserByEmail } from "@/lib/repository";
import * as repo from "@/lib/repository";
import { pickSystemMailbox, sendSystemEmail } from "@/lib/mail-service";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return withDb(async ({ db, env }) => {
    const { email } = await readJson<{ email: string }>(req);
    const clean = normalizeEmail(email ?? "");
    if (!clean) return apiError("Enter a valid email address");
    const user = await getUserByEmail(db, clean);
    if (!user || user.status !== "active") {
      // Do not reveal whether the account exists; still return ok.
      return json({ ok: true });
    }
    const { code, magicToken } = await createOtp(db, clean);
    const mail = loginUrl(env, clean, code, magicToken);
    // Deliver via the instance's own mail stack (any configured domain).
    let delivered = false;
    for (const d of await repo.listDomains(db)) {
      const fromBox = await pickSystemMailbox(db, d.id);
      if (!fromBox) continue;
      const res = await sendSystemEmail(db, env, { fromMailbox: fromBox, to: clean, subject: mail.subject, html: mail.html, text: mail.text });
      if (res.ok) { delivered = true; break; }
    }
    return json({ ok: true, ...(delivered ? {} : { devCode: code }) });
  });
}
