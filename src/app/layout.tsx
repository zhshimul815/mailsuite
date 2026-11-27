import type { Metadata, Viewport } from "next";
import { ThemeProvider } from "@/components/theme";
import { Toaster } from "@/components/ui/sonner";
import { getDb } from "@/lib/db";
import { getEnv } from "@/lib/bindings";
import { getSettings } from "@/lib/settings";
import "./globals.css";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  let appName = process.env.APP_NAME ?? "MailSuite";
  let description = "Self-hosted business email inbox and booking pages on Cloudflare.";
  let themeColor = "#0f766e";
  try {
    const db = await getDb(await getEnv());
    const settings = await getSettings(db);
    appName = settings.branding.appName;
    description = settings.bookingPage.welcomeText || description;
    themeColor = settings.branding.accentColor;
  } catch {
    /* setup not complete yet */
  }
  return {
    title: { default: appName, template: `%s · ${appName}` },
    description,
    manifest: "/manifest.webmanifest",
    icons: {
      icon: [{ url: "/logo.svg", type: "image/svg+xml" }, { url: "/icons/icon-192.png", sizes: "192x192" }],
      apple: "/icons/apple-touch-icon.png",
    },
    themeColor,
  };
}

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen bg-background font-sans text-foreground antialiased">
        <ThemeProvider defaultTheme="system">
          {children}
          <Toaster richColors closeButton position="bottom-right" />
        </ThemeProvider>
      </body>
    </html>
  );
}
