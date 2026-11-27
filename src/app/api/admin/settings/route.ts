import { json, readJson, requireApiAdmin, withDb } from "@/lib/api";
import { getSettings, saveSettings, sanitizeCustomCss, type AppSettings } from "@/lib/settings";
import * as repo from "@/lib/repository";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withDb(async ({ db }) => {
    await requireApiAdmin(db, req);
    const settings = await getSettings(db);
    const { vapid, ...rest } = settings;
    void vapid;
    return json({ settings: { ...rest, vapid: settings.vapid ? { publicKey: settings.vapid.publicKey } : null } });
  });
}

export async function PUT(req: Request) {
  return withDb(async ({ db }) => {
    const admin = await requireApiAdmin(db, req);
    const body = await readJson<{ settings: Partial<AppSettings> }>(req);
    const current = await getSettings(db);
    const incoming = body.settings ?? {};
    const next: AppSettings = {
      ...current,
      ...incoming,
      branding: { ...current.branding, ...(incoming.branding ?? {}) },
      features: { ...current.features, ...(incoming.features ?? {}) },
      bookingPage: { ...current.bookingPage, ...(incoming.bookingPage ?? {}) },
      locale: { ...current.locale, ...(incoming.locale ?? {}) },
      vapid: current.vapid, // managed by the push system, not the settings form
    };
    if (next.customCss) next.customCss = sanitizeCustomCss(next.customCss);
    if (next.defaultSignatureHtml) {
      const { sanitizeHtml } = await import("@/lib/email/sanitize");
      next.defaultSignatureHtml = sanitizeHtml(next.defaultSignatureHtml);
    }
    await saveSettings(db, next);
    await repo.audit(db, admin.id, "settings.updated");
    return json({ ok: true });
  });
}
