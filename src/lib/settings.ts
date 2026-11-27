import type { SqlDb } from "./db";
import { parseJson } from "./db";

export interface BrandingSettings {
  appName: string;
  logoUrl: string | null;
  accentColor: string;
  defaultTheme: "light" | "dark" | "system";
}

export interface AppSettings {
  branding: BrandingSettings;
  defaultSignatureHtml: string;
  undoSendSeconds: number;
  remoteImagesDefault: "block" | "allow";
  defaultQuotaBytes: number;
  trashPurgeDays: number;
  spamPurgeDays: number;
  draftCleanupDays: number;
  features: {
    booking: boolean;
    sharedMailboxes: boolean;
    staffCreateMailboxes: boolean;
    webPush: boolean;
    customCss: boolean;
  };
  bookingPage: { welcomeText: string; headerText: string };
  locale: { timezone: string; language: string };
  customCss: string;
  vapid: { publicKey: string; privateKeyEnc: string; subject: string } | null;
}

export const DEFAULT_SETTINGS: AppSettings = {
  branding: { appName: "MailSuite", logoUrl: null, accentColor: "#0f172a", defaultTheme: "system" },
  defaultSignatureHtml: "",
  undoSendSeconds: 5,
  remoteImagesDefault: "block",
  defaultQuotaBytes: 1073741824,
  trashPurgeDays: 30,
  spamPurgeDays: 30,
  draftCleanupDays: 90,
  features: { booking: true, sharedMailboxes: true, staffCreateMailboxes: true, webPush: true, customCss: false },
  bookingPage: { welcomeText: "", headerText: "" },
  locale: { timezone: "UTC", language: "en" },
  customCss: "",
  vapid: null,
};

const KEY = "app_settings";

export async function getSettings(db: SqlDb): Promise<AppSettings> {
  const row = await db.first<{ value: string }>("SELECT value FROM settings WHERE key = ?", KEY);
  if (!row) return structuredClone(DEFAULT_SETTINGS);
  const parsed = parseJson<Partial<AppSettings>>(row.value, {});
  return deepMerge(structuredClone(DEFAULT_SETTINGS), parsed);
}

export async function saveSettings(db: SqlDb, settings: AppSettings): Promise<void> {
  await db.run(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    KEY,
    JSON.stringify(settings),
  );
}

function deepMerge<T>(base: T, patch: Partial<T>): T {
  if (patch == null || typeof patch !== "object") return base;
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    const cur = (base as Record<string, unknown>)[k];
    if (v && typeof v === "object" && !Array.isArray(v) && cur && typeof cur === "object") {
      deepMerge(cur, v as Partial<never>);
    } else if (v !== undefined) {
      (base as Record<string, unknown>)[k] = v;
    }
  }
  return base;
}

/** Minimal CSS sanitiser for the admin custom-CSS field (PLAN §13.1). */
export function sanitizeCustomCss(css: string): string {
  return css
    .replace(/<\/style/gi, "")
    .replace(/@import[^;]+;/gi, (m) => (/https?:\/\/fonts\.googleapis\.com/.test(m) ? m : ""))
    // url(...) is stripped except Google Fonts hosts (font loading only).
    .replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (m, _q, target: string) =>
      /https?:\/\/fonts\.(googleapis|gstatic)\.com/.test(target) ? m : "none")
    .replace(/expression\s*\([^)]*\)/gi, "")
    .replace(/javascript:/gi, "")
    .replace(/behavior\s*:/gi, "")
    .slice(0, 50_000);
}
