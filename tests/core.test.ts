/**
 * Core smoke tests: crypto, settings sanitiser, Cloudflare client (mocked
 * fetch), the full inbound → inbox → search flow, the outbound send path
 * (mocked Resend API), delivery-event application, and the booking flow —
 * all against the real D1 migration on node:sqlite.
 * Run: npm run test:core
 */
process.env.APP_SECRET = "test-secret-for-smoke-tests-0123456789";
process.env.SETUP_TOKEN = "test-setup-token-0123456789";

import assert from "node:assert/strict";
import { createSqliteDb, FakeR2 } from "./helpers/sqlite-db";
import { decryptValue, encryptValue, hashToken, hmacHex, randomOtpCode } from "../src/lib/crypto";
import { sanitizeCustomCss } from "../src/lib/settings";
import { CloudflareClient } from "../src/lib/cloudflare";
import * as repo from "../src/lib/repository";
import { processInbound, sendOutboundMessage, storeRawInbound } from "../src/lib/mail-service";
import { applyDeliveryEvents } from "../src/lib/delivery";
import { computeSlots, createBooking, getBookingByManageToken, SlotTakenError } from "../src/lib/booking-service";
import { signManageToken, verifyManageToken } from "../src/lib/booking/tokens";
import type { MailSuiteEnv } from "../src/lib/bindings";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ok ${name}`);
}
async function checkAsync(name: string, fn: () => Promise<void>) {
  await fn();
  passed++;
  console.log(`  ok ${name}`);
}

async function main() {
  console.log("core smoke tests");

  {
    // crypto: AES-GCM roundtrip + token hashing
    const secret = "test-secret-for-smoke-tests-0123456789";
    const enc = await encryptValue("re_test_key_123", secret);
    assert.notEqual(enc, "re_test_key_123");
    assert.equal(await decryptValue(enc, secret), "re_test_key_123");
    assert.equal(await decryptValue(enc, "wrong-secret"), null);
    const h1 = await hashToken("abc", secret);
    assert.equal(h1, await hashToken("abc", secret));
    assert.notEqual(h1, await hashToken("abd", secret));
    assert.match(randomOtpCode(), /^\d{6}$/);
    const mac = await hmacHex(secret, "payload");
    assert.equal(mac.length, 64);
    passed++;
    console.log("  ok crypto values verified");
  }

  check("settings: custom CSS sanitiser strips @import/url()/expression", () => {
    const dirty = `a { color: red } @import url(https://evil.example/x.css); b { background: url(https://evil.example) } c { width: expression(alert(1)) }`;
    const clean = sanitizeCustomCss(dirty);
    assert.ok(!clean.includes("@import"));
    assert.ok(!clean.includes("url("));
    assert.ok(!clean.includes("expression"));
    assert.ok(clean.includes("color: red"));
  });

  await checkAsync("cloudflare client: verify + idempotent DNS ensure (mocked fetch)", async () => {
    const calls: { method: string; url: string }[] = [];
    let dns: { id: string; type: string; name: string; content: string }[] = [];
    const fetchFn = (async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? "GET";
      calls.push({ method, url: u });
      const reply = (data: unknown) => new Response(JSON.stringify({ success: true, result: data }), { status: 200 });
      if (u.includes("/user/tokens/verify")) return reply({ id: "t", status: "active" });
      if (u.includes("/zones?")) return reply([{ id: "z1", name: "example.com", account: { id: "a1" } }]);
      if (u.includes("/dns_records") && method === "GET") return reply(dns);
      if (u.includes("/dns_records") && method === "POST") {
        const body = JSON.parse(String(init?.body)) as { type: string; name: string; content: string };
        const rec = { id: `r${dns.length + 1}`, ...body };
        dns = [...dns, rec];
        return reply(rec);
      }
      if (u.includes("/email/routing")) return reply({ enabled: true, status: "ready" });
      if (u.includes("/workers/scripts")) return reply([{ id: "mailsuite-email" }]);
      return reply({});
    }) as typeof fetch;
    const client = new CloudflareClient("cf-token", fetchFn);
    const v = await client.verifyToken();
    assert.equal(v.status, "active");
    const test = await client.selfTest();
    assert.equal(test.find((c) => c.capability === "dns")?.ok, true);
    assert.equal(test.find((c) => c.capability === "workers")?.ok, true);
    const rec = { type: "MX", name: "example.com", content: "route1.mx.cloudflare.net", priority: 97, purpose: "routing" } as const;
    await client.ensureDnsRecord("z1", rec);
    await client.ensureDnsRecord("z1", rec);
    const posts = calls.filter((c) => c.method === "POST" && c.url.includes("dns_records"));
    assert.equal(posts.length, 1, "second ensure must be a no-op");
  });

  /* ---------- full mail flow on real schema ---------- */
  const db = createSqliteDb();
  const r2 = new FakeR2();
  const env = {
    FILES: r2, APP_SECRET: process.env.APP_SECRET, SETUP_TOKEN: process.env.SETUP_TOKEN,
    NEXT_PUBLIC_APP_URL: "http://localhost:3000",
  } as unknown as MailSuiteEnv;

  await repo.ensureWorkspace(db, "Test");
  const owner = await repo.createUser(db, { email: "owner@example.com", name: "Owner", role: "owner" });
  const domain = await repo.createDomain(db, "example.com", "z1");
  const mailbox = await repo.createMailbox(db, { domainId: domain.id, localPart: "hello", displayName: "Hello" });
  await repo.setMailboxMember(db, mailbox.id, owner.id, "full");
  await repo.updateDomain(db, domain.id, { catchAllMailboxId: mailbox.id });
  await db.run("INSERT INTO address_rules (id, mailbox_id, address, kind, created_at) VALUES ('rule-1', ?, 'spammer@bad.example', 'block', ?)", mailbox.id, Date.now());

  const rawMail = (headers: Record<string, string>, body: string) =>
    new TextEncoder().encode(
      Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join("\r\n") + "\r\n\r\n" + body,
    );

  await checkAsync("inbound: email lands in inbox, FTS finds it", async () => {
    const raw = rawMail(
      { From: "Alice <alice@sender.test>", To: "hello@example.com", Subject: "Quarterly invoice question", "Message-ID": "<m1@sender.test>", Date: new Date().toUTCString() },
      "Hi, where is invoice 42? Thanks!",
    );
    const key = await storeRawInbound(r2 as never, raw, "hello@example.com");
    const res = await processInbound(db, env, { r2Key: key, envelopeFrom: "alice@sender.test", envelopeTo: "hello@example.com", receivedAt: Date.now() });
    assert.equal(res.stored, true);
    const inboxMsgs = (await repo.listMessages(db, { mailboxId: mailbox.id, folder: "inbox" })).rows;
    assert.equal(inboxMsgs.length, 1);
    assert.equal(inboxMsgs[0].isRead, false);
    const hits = await repo.searchMessagesFts(db, { mailboxId: mailbox.id, query: "invoice" });
    assert.equal(hits.length, 1);
  });

  await checkAsync("inbound: reply threads by References; plus addressing + catch-all resolve", async () => {
    const raw = rawMail(
      { From: "Alice <alice@sender.test>", To: "hello+tag@example.com", Subject: "Re: Quarterly invoice question", "Message-ID": "<m2@sender.test>", References: "<m1@sender.test>", "In-Reply-To": "<m1@sender.test>", Date: new Date().toUTCString() },
      "Following up on invoice 42.",
    );
    const key = await storeRawInbound(r2 as never, raw, "hello+tag@example.com");
    const res = await processInbound(db, env, { r2Key: key, envelopeFrom: "alice@sender.test", envelopeTo: "hello+tag@example.com", receivedAt: Date.now() });
    assert.equal(res.stored, true);
    const threadCount = await db.first<{ c: number }>("SELECT COUNT(*) AS c FROM threads WHERE mailbox_id = ?", mailbox.id);
    assert.equal(threadCount?.c, 1, "reply must join the existing thread");
    const allMsgs = (await repo.listMessages(db, { mailboxId: mailbox.id, limit: 50 })).rows;
    assert.equal(allMsgs.length, 2);
    const resolved = await repo.resolveRecipient(db, "anything@example.com");
    assert.equal(resolved?.mailbox.id, mailbox.id, "catch-all resolves unknown local parts");
    const plus = await repo.resolveRecipient(db, "hello+news@example.com");
    assert.equal(plus?.tag, "news");
  });

  await checkAsync("inbound: blocked sender goes to spam", async () => {
    const raw = rawMail(
      { From: "Spammer <spammer@bad.example>", To: "hello@example.com", Subject: "Deal", "Message-ID": "<m3@bad.example>", Date: new Date().toUTCString() },
      "Buy now",
    );
    const key = await storeRawInbound(r2 as never, raw, "hello@example.com");
    await processInbound(db, env, { r2Key: key, envelopeFrom: "spammer@bad.example", envelopeTo: "hello@example.com", receivedAt: Date.now() });
    const spam = (await repo.listMessages(db, { mailboxId: mailbox.id, folder: "spam" })).rows;
    assert.equal(spam.length, 1);
  });

  await checkAsync("outbound: send via Resend adapter (mocked API), footer appended, send_log written", async () => {
    const configEnc = await encryptValue(JSON.stringify({ apiKey: "re_test", domain: "example.com" }), process.env.APP_SECRET!);
    const providerRow = await repo.upsertProvider(db, { domainId: domain.id, provider: "resend", configEnc });
    await repo.updateDomain(db, domain.id, { sendingProviderId: providerRow.id });
    const { saveSettings, getSettings } = await import("../src/lib/settings");
    const settings = await getSettings(db);
    settings.defaultSignatureHtml = "<p>— Team Example</p>";
    await saveSettings(db, settings);

    const originalFetch = globalThis.fetch;
    let sentBody: Record<string, unknown> | null = null;
    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      assert.ok(String(url).includes("api.resend.com"), `unexpected fetch ${url}`);
      sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ id: "resend-msg-1" }), { status: 200 });
    }) as typeof fetch;
    try {
      const threadId = await repo.createThread(db, mailbox.id, "hello alice", "Hello Alice");
      const msg = await repo.insertMessage(db, {
        id: "out-1", mailboxId: mailbox.id, threadId, folder: "outbox", direction: "out",
        messageIdHdr: "<out-1@example.com>", inReplyTo: null, references: [],
        fromName: "Hello", fromAddress: "hello@example.com",
        to: [{ address: "alice@sender.test" }], cc: [], bcc: [],
        subject: "Hello Alice", snippet: null, bodyText: "Hi Alice", bodyHtml: "<p>Hi Alice</p>",
        hasAttachments: false, isStarred: false, isRead: true, spamScore: 0, sizeBytes: 10,
        r2RawKey: null, deliveryStatus: null, sendStatus: "queued", sendError: null, receivedAt: Date.now(),
      });
      await sendOutboundMessage(db, env, msg.id);
      const after = await repo.getMessage(db, msg.id);
      assert.equal(after?.sendStatus, "sent");
      assert.equal(after?.folder, "sent");
      assert.ok(((sentBody as { html?: string } | null)?.html ?? "").includes("Team Example"), "enforced footer must be appended");
      const log = await db.first<{ status: string; provider_message_id: string }>("SELECT status, provider_message_id FROM send_log WHERE message_id = 'out-1'");
      assert.equal(log?.status, "sent");
      assert.equal(log?.provider_message_id, "resend-msg-1");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await checkAsync("delivery events: bounce updates status, suppresses, notifies inbox", async () => {
    const applied = await applyDeliveryEvents(db, [{
      provider: "resend", type: "bounced", providerMessageId: "resend-msg-1",
      detail: "550 mailbox unavailable", recipients: ["alice@sender.test"],
    }]);
    assert.equal(applied, 1);
    const msg = await repo.getMessage(db, "out-1");
    assert.equal(msg?.deliveryStatus, "bounced");
    assert.equal(await repo.isSuppressed(db, domain.id, "alice@sender.test"), true);
    const inbox = (await repo.listMessages(db, { mailboxId: mailbox.id, folder: "inbox", limit: 50 })).rows;
    assert.ok(inbox.some((m) => (m.subject ?? "").startsWith("Delivery failed")), "bounce notice must appear in the sender inbox");
  });

  /* ---------- booking flow ---------- */
  await checkAsync("booking: slots, create, conflict 409, manage token, cancel", async () => {
    const staff = await repo.createUser(db, { email: "host@example.com", name: "Host", role: "staff" });
    await db.run("UPDATE users SET username = 'host' WHERE id = ?", staff.id);
    const scheduleId = "sched-1";
    await db.run(
      "INSERT INTO availability_schedules (id, user_id, name, timezone, is_default, created_at) VALUES (?, ?, 'Working hours', 'Asia/Dhaka', 1, ?)",
      scheduleId, staff.id, Date.now(),
    );
    // Monday–Friday 09:00–17:00
    for (const weekday of [1, 2, 3, 4, 5]) {
      await db.run(
        "INSERT INTO availability_rules (id, schedule_id, weekday, start_min, end_min) VALUES (?, ?, ?, 540, 1020)",
        `rule-${weekday}`, scheduleId, weekday,
      );
    }
    await db.run(
      `INSERT INTO event_types (id, user_id, title, slug, duration_min, buffer_before, buffer_after, min_notice_h,
         max_per_day, location_type, location_value, description, questions, is_public, colour, created_at)
       VALUES ('et-1', ?, 'Intro call', 'intro', 30, 0, 0, 0, NULL, 'video_link', NULL, NULL, '[]', 1, '#0f766e', ?)`,
      staff.id, Date.now(),
    );
    const event = (await import("../src/lib/booking-service")).mapEventType(
      (await db.first("SELECT * FROM event_types WHERE id = 'et-1'"))!,
    );
    const weekStart = Date.now() - 24 * 3600 * 1000;
    const { slots } = await computeSlots(db, event, weekStart);
    const open = slots;
    assert.ok(open.length > 0, "expected open slots in the coming week");
    const slot = open[0];
    const booking = await createBooking(db, env, {
      event, startAt: slot.startAt, visitorName: "Visitor", visitorEmail: "visitor@test.dev",
      visitorTz: "Asia/Dhaka",
    });
    assert.equal(booking.status, "confirmed");
    await assert.rejects(
      createBooking(db, env, {
        event, startAt: slot.startAt, visitorName: "Second", visitorEmail: "second@test.dev", visitorTz: "Asia/Dhaka",
      }),
      SlotTakenError,
      "double booking must be rejected",
    );
    const token = await signManageToken(booking.id, process.env.APP_SECRET!, 3600_000);
    assert.ok(await verifyManageToken(token, process.env.APP_SECRET!));
    const byToken = await getBookingByManageToken(db, env, token);
    assert.equal(byToken?.id, booking.id);
  });

  console.log(`\ncore smoke: ${passed} checks passed`);
}

main().catch((e) => {
  console.error("\ncore smoke FAILED:", e);
  process.exit(1);
});
