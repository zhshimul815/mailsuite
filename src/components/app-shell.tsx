"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  BarChart3, CalendarDays, CalendarCheck2, Globe, Inbox, KeyRound, LayoutDashboard,
  LogOut, Mail, ScrollText, Settings, ShieldCheck, Users, Wrench,
} from "lucide-react";
import { toast } from "sonner";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { PwaRegister } from "@/components/pwa-register";

interface Me { id: string; name: string | null; email: string; role: string; username: string | null }

const APP_NAV = [
  { href: "/app/inbox", label: "Inbox", icon: Inbox },
  { href: "/app/calendar", label: "Calendar", icon: CalendarDays },
  { href: "/app/bookings", label: "Bookings", icon: CalendarCheck2 },
  { href: "/app/settings", label: "Settings", icon: Settings },
];

const ADMIN_NAV = [
  { href: "/admin", label: "Overview", icon: LayoutDashboard },
  { href: "/admin/domains", label: "Domains & DNS", icon: Globe },
  { href: "/admin/providers", label: "Providers & keys", icon: KeyRound },
  { href: "/admin/team", label: "Team & staff", icon: Users },
  { href: "/admin/mailboxes", label: "Mailboxes", icon: Mail },
  { href: "/admin/delivery", label: "Delivery report", icon: BarChart3 },
  { href: "/admin/settings", label: "Settings & branding", icon: ShieldCheck },
  { href: "/admin/audit", label: "Audit log", icon: ScrollText },
  { href: "/admin/system", label: "System", icon: Wrench },
];

export function AppShell({ children, section }: { children: React.ReactNode; section: "app" | "admin" }) {
  const pathname = usePathname();
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    fetch("/api/auth/me").then(async (r) => {
      if (!r.ok) { router.push("/login"); return; }
      const data = (await r.json()) as { user: Me };
      setMe(data.user);
    }).catch(() => undefined);
    const loadUnread = () => {
      fetch("/api/mailboxes").then((r) => r.json()).then((d: { mailboxes?: { unread: number }[] }) => {
        const total = (d.mailboxes ?? []).reduce((a, b) => a + b.unread, 0);
        setUnread(total);
        if ("setAppBadge" in navigator) {
          if (total > 0) void (navigator as Navigator & { setAppBadge(n: number): Promise<void> }).setAppBadge(total);
          else void (navigator as Navigator & { clearAppBadge(): Promise<void> }).clearAppBadge();
        }
      }).catch(() => undefined);
    };
    loadUnread();
    const t = setInterval(loadUnread, 60_000);
    return () => clearInterval(t);
  }, [router]);

  const nav = section === "admin" ? ADMIN_NAV : APP_NAV;
  const isAdmin = me?.role === "owner" || me?.role === "admin";

  return (
    <div className="flex min-h-screen">
      <PwaRegister />
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r bg-sidebar md:flex">
        <div className="flex items-center gap-2 px-4 py-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.svg" alt="" className="h-8 w-8" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold leading-tight">{process.env.NEXT_PUBLIC_APP_NAME ?? "MailSuite"}</p>
            <p className="truncate text-xs text-muted-foreground">{section === "admin" ? "Admin" : me?.email}</p>
          </div>
        </div>
        <nav className="flex-1 space-y-0.5 px-2">
          {nav.map((item) => {
            const active = item.href === "/admin" || item.href === "/app/inbox"
              ? pathname === item.href
              : pathname.startsWith(item.href);
            return (
              <Link key={item.href} href={item.href}
                className={cn(
                  "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-all duration-[140ms] active:scale-[0.98]",
                  active ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground" : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
                )}>
                <item.icon className="h-4 w-4" />
                {item.label}
                {item.href === "/app/inbox" && unread > 0 && (
                  <span className="ml-auto rounded-full bg-primary px-1.5 py-0.5 text-[11px] font-semibold text-primary-foreground ms-pop">{unread}</span>
                )}
              </Link>
            );
          })}
          {section === "app" && isAdmin && (
            <Link href="/admin" className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-foreground">
              <ShieldCheck className="h-4 w-4" /> Admin panel
            </Link>
          )}
          {section === "admin" && (
            <Link href="/app/inbox" className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-foreground">
              <Inbox className="h-4 w-4" /> Back to inbox
            </Link>
          )}
        </nav>
        <div className="border-t p-3">
          <div className="flex items-center gap-2.5">
            <Avatar className="h-8 w-8">
              <AvatarFallback className="text-xs">{(me?.name ?? me?.email ?? "?").slice(0, 2).toUpperCase()}</AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium leading-tight">{me?.name ?? "…"}</p>
              <p className="truncate text-xs capitalize text-muted-foreground">{me?.role}</p>
            </div>
            <Button size="icon" variant="ghost" aria-label="Sign out" onClick={async () => {
              await fetch("/api/auth/logout", { method: "POST" });
              toast.success("Signed out");
              router.push("/login");
            }}>
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile top bar */}
        <header className="flex items-center gap-2 border-b px-3 py-2.5 md:hidden">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.svg" alt="" className="h-7 w-7" />
          <span className="text-sm font-semibold">{section === "admin" ? "Admin" : "MailSuite"}</span>
          <div className="ml-auto flex gap-1">
            {nav.slice(0, 4).map((item) => (
              <Link key={item.href} href={item.href} aria-label={item.label}
                className={buttonVariants({ size: "icon", variant: pathname.startsWith(item.href) ? "secondary" : "ghost" })}>
                <item.icon className="h-4 w-4" />
              </Link>
            ))}
          </div>
        </header>
        <main className="min-w-0 flex-1">{children}</main>
        {/* Mobile bottom nav */}
        <nav className="sticky bottom-0 grid grid-cols-4 border-t bg-background/95 backdrop-blur md:hidden">
          {(section === "app" ? APP_NAV : ADMIN_NAV.slice(0, 4)).map((item) => {
            const active = pathname.startsWith(item.href);
            return (
              <Link key={item.href} href={item.href}
                className={cn("flex flex-col items-center gap-0.5 py-2 text-[11px] transition-colors", active ? "text-primary" : "text-muted-foreground")}>
                <item.icon className="h-5 w-5" />
                {item.label.split(" ")[0]}
                {item.href === "/app/inbox" && unread > 0 && <span className="absolute" />}
              </Link>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
