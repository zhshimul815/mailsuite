import { json, requireApiAdmin, withDb } from "@/lib/api";
import { n, s } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Admin overview + delivery report + free-tier meters (PLAN §9). */
export async function GET(req: Request) {
  return withDb(async ({ db }) => {
    await requireApiAdmin(db, req);
    const url = new URL(req.url);
    const days = Math.min(90, Math.max(1, Number(url.searchParams.get("days") ?? 30)));
    const since = Date.now() - days * 24 * 3600 * 1000;
    const sinceDate = new Date(since).toISOString().slice(0, 10);

    const totals = {
      mailboxes: (await db.first<{ c: number }>("SELECT COUNT(*) AS c FROM mailboxes WHERE status = 'active'"))?.c ?? 0,
      users: (await db.first<{ c: number }>("SELECT COUNT(*) AS c FROM users WHERE status = 'active'"))?.c ?? 0,
      domains: (await db.first<{ c: number }>("SELECT COUNT(*) AS c FROM domains"))?.c ?? 0,
      messagesStored: (await db.first<{ c: number }>("SELECT COUNT(*) AS c FROM messages"))?.c ?? 0,
      bookings: (await db.first<{ c: number }>("SELECT COUNT(*) AS c FROM bookings WHERE created_at >= ?", since))?.c ?? 0,
      sent: (await db.first<{ c: number }>("SELECT COUNT(*) AS c FROM send_log WHERE status = 'sent' AND at >= ?", since))?.c ?? 0,
      failed: (await db.first<{ c: number }>("SELECT COUNT(*) AS c FROM send_log WHERE status = 'failed' AND at >= ?", since))?.c ?? 0,
      received: (await db.first<{ c: number }>("SELECT COUNT(*) AS c FROM messages WHERE direction = 'in' AND received_at >= ?", since))?.c ?? 0,
    };

    const deliveryRows = await db.all<{ event_type: string; c: number }>(
      "SELECT event_type, COUNT(*) AS c FROM delivery_events WHERE at >= ? GROUP BY event_type", since);
    const delivery: Record<string, number> = { delivered: 0, bounced: 0, complained: 0, delayed: 0, sent: 0 };
    for (const r of deliveryRows) delivery[r.event_type] = r.c;
    const rates = {
      deliveryRate: delivery.delivered + delivery.bounced > 0
        ? Math.round((delivery.delivered / (delivery.delivered + delivery.bounced)) * 1000) / 10 : null,
      bounceRate: totals.sent > 0 ? Math.round((delivery.bounced / totals.sent) * 1000) / 10 : null,
      complaintRate: totals.sent > 0 ? Math.round((delivery.complained / totals.sent) * 1000) / 10 : null,
    };

    const perDayRows = await db.all(
      `SELECT date, direction, SUM(count) AS count, SUM(failures) AS failures
       FROM stats_daily WHERE date >= ? GROUP BY date, direction ORDER BY date ASC`,
      sinceDate,
    );
    const byDay = new Map<string, { day: string; in_count: number; out_count: number; failures: number }>();
    for (const r of perDayRows) {
      const day = s(r.date);
      const entry = byDay.get(day) ?? { day, in_count: 0, out_count: 0, failures: 0 };
      if (s(r.direction) === "in") entry.in_count += n(r.count);
      if (s(r.direction) === "out") entry.out_count += n(r.count);
      entry.failures += n(r.failures);
      byDay.set(day, entry);
    }

    const storageBytes = ((await db.first<{ s: number }>("SELECT COALESCE(SUM(size_bytes), 0) AS s FROM messages"))?.s ?? 0)
      + ((await db.first<{ s: number }>("SELECT COALESCE(SUM(size_bytes), 0) AS s FROM attachments"))?.s ?? 0);

    const meters = [
      { name: "Workers requests", limit: 100_000, unit: "req/day (free tier)", note: "Counted by Cloudflare; see the Cloudflare dashboard for exact usage." },
      { name: "D1 storage", limit: 5 * 1024 * 1024 * 1024, unit: "5 GB (free tier)", note: `Message metadata tracked locally ≈ ${storageBytes.toLocaleString()} bytes incl. attachment sizes.` },
      { name: "R2 storage", limit: 10 * 1024 * 1024 * 1024, unit: "10 GB (free tier)", note: "Raw .eml + attachments live in R2." },
      { name: "Queues operations", limit: 10_000, unit: "ops/day (free tier)", note: "First wall at scale (PLAN §15)." },
    ];

    const recentFailures = (await db.all(
      "SELECT id, provider, status, error, at FROM send_log WHERE status = 'failed' ORDER BY at DESC LIMIT 10",
    )).map((r) => ({ id: s(r.id), provider: r.provider as string | null, status: s(r.status), error: r.error as string | null, created_at: n(r.at) }));

    return json({
      totals, delivery, rates, perDay: [...byDay.values()], storageBytes, meters, recentFailures,
    });
  });
}
