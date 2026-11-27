import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getEnv } from "@/lib/bindings";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

export async function GET() {
  let appName = process.env.APP_NAME ?? "MailSuite";
  let shortName = appName;
  let themeColor = "#0f766e";
  try {
    const env = await getEnv();
    const db = await getDb(env);
    const settings = await getSettings(db);
    appName = settings.branding.appName;
    shortName = appName;
    themeColor = settings.branding.accentColor;
  } catch {
    /* unconfigured instance: fall back to env defaults */
  }
  return NextResponse.json({
    name: appName,
    short_name: shortName,
    start_url: "/app/inbox",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: themeColor,
    icons: [
      { src: "/logo.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Compose", url: "/app/inbox?compose=1", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Calendar", url: "/app/calendar", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Bookings", url: "/app/bookings", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
    ],
  }, { headers: { "Content-Type": "application/manifest+json" } });
}
