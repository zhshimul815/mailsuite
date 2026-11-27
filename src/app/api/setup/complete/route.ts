import { json, readJson, withDb } from "@/lib/api";
import { authorizeSetup } from "@/lib/setup-auth";
import { getSettings, saveSettings } from "@/lib/settings";
import * as repo from "@/lib/repository";

export const dynamic = "force-dynamic";

/** Wizard final step: branding + mark setup complete (locks /setup/<token>). */
export async function POST(req: Request) {
  return withDb(async ({ db, env }) => {
    const body = await readJson<{ token?: string; appName?: string; primaryColour?: string; tagline?: string }>(req);
    await authorizeSetup(db, env, body.token);
    const settings = await getSettings(db);
    if (body.appName) settings.branding.appName = body.appName.slice(0, 60);
    if (body.primaryColour) settings.branding.accentColor = body.primaryColour;
    if (body.tagline) settings.bookingPage.welcomeText = body.tagline.slice(0, 140);
    await saveSettings(db, settings);
    await repo.completeSetup(db);
    await repo.audit(db, null, "setup.completed");
    return json({ ok: true });
  });
}
