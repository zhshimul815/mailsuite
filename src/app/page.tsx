import Link from "next/link";
import { CalendarCheck2, Inbox, KeyRound, MailPlus, Server, ShieldCheck, Smartphone, Users } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getDb } from "@/lib/db";
import { getEnv } from "@/lib/bindings";
import { getSettings } from "@/lib/settings";
import { listUsers } from "@/lib/repository";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const FEATURES = [
  { icon: Inbox, title: "Email inbox", text: "Three-pane inbox on Cloudflare Email Routing. Threads, labels, filters, full-text search, spam scoring, catch-all, aliases, plus addressing." },
  { icon: MailPlus, title: "Three sending providers", text: "Resend, Amazon SES, or Cloudflare Email Sending per domain. Delivery events, bounce handling, suppression list." },
  { icon: CalendarCheck2, title: "Booking pages", text: "Event types, availability rules, public booking page, confirmation and reminder email,.ics file, signed cancel and reschedule links." },
  { icon: Users, title: "Team mailboxes", text: "Owner, admin and staff roles. Shared inboxes with per-mailbox access, presence and assignment." },
  { icon: ShieldCheck, title: "Admin panel", text: "Domains, DNS, provider keys (AES-GCM encrypted), quotas, branding, audit log, delivery report, free-tier meters." },
  { icon: Smartphone, title: "PWA", text: "Installable. Offline reading cache, compose outbox, unread badge, web-push new-mail notifications." },
];

export default async function LandingPage() {
  let appName = process.env.APP_NAME ?? "MailSuite";
  let tagline = "Self-hosted business email and booking on Cloudflare.";
  let logoUrl: string | null = null;
  let primary = "#0f766e";
  let customCss = "";
  let setupDone = false;
  try {
    const env = await getEnv();
    const db = await getDb(env);
    const settings = await getSettings(db);
    appName = settings.branding.appName;
    tagline = settings.bookingPage.welcomeText || tagline;
    logoUrl = settings.branding.logoUrl;
    primary = settings.branding.accentColor;
    customCss = settings.features.customCss ? settings.customCss : "";
    setupDone = (await listUsers(db)).length > 0;
  } catch {
    /* database not configured yet */
  }

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-6xl flex-col px-4 sm:px-6">
      {customCss ? <style>{customCss}</style> : null}
      <header className="flex items-center justify-between py-5">
        <div className="flex items-center gap-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={logoUrl ?? "/logo.svg"} alt={appName} className="h-9 w-9 rounded-lg object-contain" />
          <span className="text-lg font-semibold tracking-tight">{appName}</span>
        </div>
        <nav className="flex items-center gap-2">
          <Link href="/login" className={buttonVariants({ variant: "ghost", size: "sm" })}>Sign in</Link>
          {!setupDone ? (
            <Link href="/setup" className={cn(buttonVariants({ size: "sm" }))} style={{ backgroundColor: primary }}>Set up instance</Link>
          ) : null}
        </nav>
      </header>

      <main className="flex-1">
        <section className="py-14 text-center sm:py-20">
          <h1 className="mx-auto max-w-2xl text-4xl font-bold tracking-tight sm:text-5xl">
            Business email + booking, on your domain
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-base text-muted-foreground sm:text-lg">{tagline}</p>
          <p className="mx-auto mt-2 max-w-xl text-sm text-muted-foreground">
            One Cloudflare account: Email Routing for inbound, D1, R2, Queues. Open source, MIT.
          </p>
          <div className="mt-8 flex items-center justify-center gap-3">
            <Link href={setupDone ? "/login" : "/setup"} className={buttonVariants({ size: "lg" })} style={{ backgroundColor: primary }}>
              {setupDone ? "Open inbox" : "Start setup"}
            </Link>
            <Link href="/login" className={buttonVariants({ size: "lg", variant: "outline" })}>Sign in</Link>
          </div>
          <div className="mx-auto mt-10 flex max-w-lg items-center justify-center gap-6 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5"><Server className="h-3.5 w-3.5" /> Cloudflare Workers</span>
            <span className="flex items-center gap-1.5"><KeyRound className="h-3.5 w-3.5" /> Your API keys, encrypted</span>
            <span className="flex items-center gap-1.5"><ShieldCheck className="h-3.5 w-3.5" /> No telemetry</span>
          </div>
        </section>

        <section className="grid gap-4 pb-16 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f, i) => (
            <Card key={f.title} className="ms-fade-in" style={{ animationDelay: `${i * 40}ms` }}>
              <CardHeader className="pb-2">
                <f.icon className="mb-1 h-5 w-5" style={{ color: primary }} />
                <CardTitle className="text-base">{f.title}</CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-muted-foreground">{f.text}</CardContent>
            </Card>
          ))}
        </section>

        <section className="mx-auto max-w-2xl pb-16">
          <h2 className="text-center text-xl font-semibold">Running cost</h2>
          <div className="mt-4 overflow-hidden rounded-xl border">
            <table className="w-full text-sm">
              <tbody>
                {[
                  ["Cloudflare Workers free tier", "100,000 requests/day"],
                  ["Email Routing", "Free, unlimited domains"],
                  ["D1", "5 GB, 100k writes/day free"],
                  ["R2", "10 GB free, zero egress fees"],
                  ["Queues", "10,000 operations/day free"],
                  ["Typical capacity (free tier)", "≈3,000–5,000 inbound emails/day, 10–40 mailboxes"],
                  ["Workers Paid (optional)", "$5/month — required only for Cloudflare Email Sending"],
                ].map(([k, v]) => (
                  <tr key={k} className="border-b last:border-0">
                    <td className="px-4 py-2.5 font-medium">{k}</td>
                    <td className="px-4 py-2.5 text-right text-muted-foreground">{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-center text-xs text-muted-foreground">
            Sending cost is your provider&apos;s: Resend, Amazon SES, or Cloudflare Email Sending.
          </p>
        </section>
      </main>

      <footer className="flex items-center justify-between border-t py-5 text-xs text-muted-foreground">
        <span>{appName} — email inbox + booking. MIT licence.</span>
        <span>Modules: inbox · calendar · booking</span>
      </footer>
    </div>
  );
}
