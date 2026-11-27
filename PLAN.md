# MailSuite — Complete Build Plan

**Status:** Master plan. This document is the build contract. No application code exists yet; the build follows this plan phase by phase.
**Working name:** "MailSuite" is a **placeholder**. Before any public artifact ships (repo, README, landing page), the name must be checked for: GitHub org/repo availability, npm name availability, trademark collisions, and domain availability. Do not hard-code the name anywhere except a single `APP_NAME` config value and the branding settings (see §13), so a rename is a config change, not a refactor.
**Licence:** MIT. Clean original build. Mailflare (AGPL-3.0) was feature inspiration only — no code, copy, or assets may be taken from it. Every line is written fresh.
**Positioning:** A free, open-source, self-hosted Google Workspace *email* alternative for small teams. Free business email on your own domain plus booking, hosted entirely on your own Cloudflare account. One instance = one team/workspace.

---

## 1. Product Definition

Two modules. Nothing else.

| Module | What it does |
|---|---|
| **Business email** | Custom-domain mailboxes with a full inbox (receive, read, compose, send, search, organise), shared/team mailboxes, aliases, filters, per-mailbox signatures. Inbound via Cloudflare Email Routing; outbound via the operator's choice of Resend, Amazon SES, or Cloudflare Email Sending. |
| **Booking** | Per-staff public booking pages with availability schedules, slot generation with conflict protection, confirmation/reminder emails, .ics + Google Calendar links, cancel/reschedule via signed links. |

Three surfaces:

| Surface | Who | Contents |
|---|---|---|
| **Admin panel** | Workspace owner + admins | Cloudflare connection, domains, sending providers & API keys, team & staff, system settings & branding, inbound/outbound stats, audit log. |
| **Mailbox owner app** | Every staff member (incl. admins) | Inbox, compose, folders/labels, booking calendar, event types, availability, booking link management, personal settings. Installable as a PWA (§12). |
| **Public booking page** | Anyone with the link, no login | Event picker → slot picker → details form → confirmation. Branded per admin settings. |

Explicitly **not** in this product (full list in §16): file drive, full calendar app / two-way Google Calendar sync, IMAP/POP access, mobile native apps, AI features, multi-workspace SaaS hosting.

---

## 2. Hosting Verdict: Cloudflare, All-In

**Decision: Cloudflare only. Vercel is rejected.** Reasons, in order of weight:

1. **Inbound email exists only on Cloudflare.** Receiving mail for a custom domain requires Cloudflare Email Routing (MX handling) and an **Email Worker** (`email()` handler) to accept and process messages programmatically. Vercel has no inbound email product at all — no Email Routing, no email handler. Any Vercel-hosted version would still need Cloudflare in front for receiving, splitting the system across two vendors for zero benefit.
2. **Everything else is in the same account.** D1 (database), R2 (raw mail + attachments), Queues (outbound send, reminders), Cron Triggers (rollups, purges, reminder dispatch), and Cloudflare Email Sending (`send_email` binding) are all bindings on the same Worker. One deploy, one bill, one set of credentials.
3. **One-click distribution.** The *Deploy to Cloudflare* button (`https://deploy.workers.cloudflare.com/?url=<repo>`) provisions the Worker, D1, R2, and Queues in the operator's own account. This is the distribution mechanism the product depends on (§14). Vercel's deploy button cannot provision the email pipeline.
4. **Vercel Hobby forbids commercial use.** Vercel's Hobby plan terms prohibit commercial use; a business email product is commercial by definition. Cloudflare's free tier has no such restriction.
5. **Stack continuity.** The owner already runs this exact stack in production (PushKit: Next.js 16 + OpenNext + D1/R2/Queues/Cron on Workers). Known tooling, known failure modes, reusable patterns (AES-GCM secret storage, OTP auth, migrations, smoke tests).

**Stack (fixed):**

| Layer | Choice |
|---|---|
| Framework | Next.js 16 (App Router) + TypeScript |
| Styling | Tailwind CSS v4 + shadcn/ui (Base UI flavour, matching the chosen template) |
| Runtime | Single Cloudflare Worker via OpenNext (`@opennextjs/cloudflare`) |
| Bindings | D1 (data), R2 (raw `.eml`, attachments), Queues (send/processing/reminders), Cron Triggers, `send_email` binding (optional, for Cloudflare Email Sending provider) |
| Email entry point | A separate lightweight Email Worker (same repo, second Wrangler config) exporting only an `email()` handler; it writes raw mail to R2 + a processing job to a Queue, and returns fast. The main app Worker consumes the Queue. Keeping the email handler in its own Worker avoids OpenNext cold-start weight on the mail path and lets routing rules target a small, stable Worker name. |
| Auth | Passwordless OTP / magic link (§10) |
| Mail parsing | `postal-mime` (Workers-compatible MIME parser) in the Queue consumer |
| Rich text compose | TipTap (lazy-loaded, kept out of the initial bundle) |
| HTML sanitisation | A Workers-compatible sanitiser (allowlist-based, e.g. `sanitize-html`-equivalent implemented/ported for Workers; remote images blocked by default — §5.9) |

---

## 3. UI Foundation (Already Chosen)

| Piece | Source | Use |
|---|---|---|
| Base template | `shadcnstore/shadcn-dashboard-landing-template` (free, open source) — **Next.js version only** | Landing page, admin dashboard shell, mail app shell, calendar app shell, users app, auth pages, charts pages. Everything is re-skinned/re-wired to real data; demo data is removed phase by phase. |
| Inbox layout | shadcn/ui **official Mail example** (three-pane: folders/nav, message list, reading pane; resizable panels, collapsible nav) | The structural model for the inbox. Account switcher becomes the mailbox switcher. |
| Public booking page | **Hairline UI Booking block** (`hairlineui.com/ui/booking`, free via shadcn CLI) | The complete public flow: week slots rendered in the visitor's timezone, details form on the same surface, confirmation with real .ics download, Google Calendar link, meeting link, two-step cancel. Wired via its `getSlots` / `onBook` callbacks to our API. |
| Owner calendar (v1) | The base template's calendar app | Displays bookings as events; list + month/week views sufficient for v1. |
| Owner calendar (upgrade path) | **Full Calendar** by yassir-jeraidi (MIT, shadcn registry install: `npx shadcn@latest add "https://calendar.jeraidi.dev/r/full-calendar.json"`) | Drag-and-drop rescheduling, day/week/month/year/agenda, multi-user filtering. Adopted only if v1 calendar proves insufficient (P5 stretch / post-launch). |
| Slot & conflict logic | Modelled on **OpenReserve** (MIT mini-Calendly) | All times stored in UTC; availability rules as minutes-after-midnight in the host timezone; slot generation checks overlap against existing bookings **at the database write**, not just in the UI; buffer minutes honoured. Re-implemented in our code, not copied wholesale. |

Design language: the template's theme tokens are the single source of truth. All new components use shadcn CSS variables so admin branding (§13) and dark/light both work without per-component overrides.

---

## 4. Surfaces in Detail

### 4.1 Admin panel

Routes (Next.js route group `(admin)`, guarded by role `owner|admin`):

| Area | Contents |
|---|---|
| Overview | Stat cards + charts: inbound/outbound today & 30 days, per-domain split, provider health, storage used vs free-tier walls (§11), recent audit entries. |
| Setup wizard | The full first-run and add-domain flows (§6). Re-enterable at any time to add another domain or provider. |
| Cloudflare connection | Token status (connected account ID, zone list, permission self-test results), reconnect/replace token, per-zone routing status. |
| Domains | List with status per domain (routing on/off, DNS health, sending provider, mailbox count). Add domain (wizard), suspend, remove (with data-retention warning). |
| Providers & keys | Per-domain sending provider selection; encrypted key storage; per-provider verify/test; send log with failure reasons. |
| Team & staff | Invite, resend invite, deactivate; role management; per-mailbox access matrix (§7); staff booking enablement. |
| Mailboxes | Create/archive mailboxes, set quota, assign members, aliases, catch-all designation. (Mailbox owners also self-serve creation if their role permits — §7.) |
| Settings & branding | Everything in §13.1: app name, logo, accent colour, defaults, feature toggles, retention, booking page branding, custom CSS. |
| Audit log | Filterable table of admin actions (§7.4). |
| System | Queue depths, failed jobs with retry, storage breakdown, free-tier usage meters, backup/export (full workspace JSON + raw mail export), danger zone (purge trash now, wipe instance). |

### 4.2 Mailbox owner app

Route group `(app)`. Pages: Inbox (§5), Compose (modal/window over inbox, per §11 interactions), Sent/Drafts/Starred/Spam/Trash/Archive views (same list component, folder parameter), Labels, Search results, Contacts-lite (address autocomplete sourced from message history — not a contacts product), Calendar (bookings), Booking (event types, availability, links, bookings list), Settings (signature, personal preferences, notifications/PWA, sessions).

### 4.3 Public booking page

Route `/book/[username]/[eventSlug]` (+ `/book/[username]` index listing that staff member's public event types). No auth. Rate-limited. Data fetched via the Hairline block's `getSlots(weekStart)` callback against `/api/public/availability`; booking submitted via `onBook` to `/api/public/book`. Cancel/reschedule at `/book/manage/[signedToken]` (§8.6).

---

## 5. Email — Receiving, Storage, Inbox

### 5.1 Receiving pipeline

```
Sender → Cloudflare Email Routing (MX) → routing rule → Email Worker email()
  → stream raw message to R2 (raw/<domain>/<yyyy-mm>/<messageId>.eml)
  → enqueue { r2Key, envelopeFrom, envelopeTo, receivedAt } on INBOUND Queue
  → return (accept) — target: handler completes in ms; no parsing on this path
Queue consumer (app Worker):
  → fetch raw from R2 → postal-mime parse
  → resolve recipient → mailbox (exact, alias, plus-address, catch-all — §5.3)
  → thread resolution (§5.2) → insert messages row (D1)
  → store attachments to R2 (att/<messageId>/<n>-<safeName>), rows in attachments
  → spam/rule evaluation (§5.8) → folder placement (inbox | spam)
  → update unread counters + stats_daily
  → fire webhooks (new_mail) if configured (§13.2)
```

Rejection policy: the Email Worker accepts everything routed to it. Unknown recipients on a domain **without** catch-all are accepted-then-discarded with a stats counter (Email Routing rules are per-address or catch-all; a rule targeting the Worker receives the mail, and silently dropping unknown local parts avoids backscatter). Bounce generation is out of scope.

Size limits: Cloudflare Email Routing rejects messages above ~25 MB upstream. Attachments that would exceed the mailbox quota are stored but flagged; quota enforcement on inbound is warn-only (never bounce a sender because the recipient is over quota — place in inbox, banner the owner).

### 5.2 Threading

- Store `message_id`, `in_reply_to`, and the full `references` array (JSON) per message.
- Thread key resolution order: (1) last Message-ID in `References` that exists in this mailbox → its `thread_id`; (2) `In-Reply-To` match; (3) normalised subject match (`Re:`/`Fwd:` prefixes stripped, within the same mailbox, within 90 days) as a weak fallback; (4) new thread.
- Sent messages are inserted with their generated Message-ID so replies thread back.
- `threads` table holds denormalised `subject`, `last_message_at`, `message_count`, `unread_count`, participant list — list views read threads, not messages, for inbox-style grouping. (Single-message view remains available via a display toggle; default is threaded.)

### 5.3 Addressing

- **Mailboxes**: primary address per mailbox (`name@domain`).
- **Aliases**: additional addresses (rows in `mailboxes` with `kind='alias'`, `target_mailbox_id`) — mail delivered to the target; aliases selectable as From when composing if the user has access to the target.
- **Plus addressing**: `name+tag@domain` delivers to `name@domain` automatically; the tag is stored on the message for filtering. No configuration needed; documented.
- **Catch-all**: one mailbox per domain may be flagged catch-all; unmatched local parts deliver there. Toggle in admin (§13.1). Routing uses a Cloudflare catch-all rule → Email Worker.

### 5.4 Folders, labels, organisation

- System folders: `inbox, sent, drafts, starred (flag, not a folder), spam, trash, archive`. Implemented as `messages.folder` enum + `is_starred` flag; a message is in exactly one folder.
- **Labels**: many-to-many (`labels`, `message_labels`), user-created per mailbox (shared mailboxes share their label set), colour from a fixed palette. Labels render in nav with counts.
- **Star, archive, trash**: trash auto-purges after retention days (default 30, admin-configurable) via Cron.
- **Bulk actions**: select-all-in-view, mark read/unread, move, label, delete — all optimistic (§11).
- **Unread counts**: maintained as counters on `mailboxes` + per-folder counts cached in a `mailbox_counters` row, updated transactionally in the consumer and on user actions; the client patches counts locally without refetch (§11).

### 5.5 Search

D1 strategy, honestly scoped:

- **Phase 1 (P2)**: indexed `LIKE` queries over `subject`, `from_address`, `from_name`, snippet — with indexes on `(mailbox_id, folder, date)` and `(mailbox_id, from_address)`. Prefix/substring search on subject and sender only.
- **Phase 2 (P4)**: SQLite **FTS5** virtual table `messages_fts(subject, from_name, body_text)` with triggers (or consumer-maintained inserts) — D1 supports FTS5. Full-text over subject/sender/body, with filters (`from:`, `to:`, `in:spam`, `has:attachment`, `before:`, `after:`, `label:`) parsed from the query string.
- **Stated limits** (also stated in docs): FTS index roughly doubles text storage; body text is capped at 100 KB per message for indexing; no attachment-content search; no fuzzy/typo tolerance. Search quality is "good Gmail-lite", not Gmail. This is an accepted, documented limitation (§15).

### 5.6 Compose & sending (UI side)

- TipTap rich-text editor, lazy-loaded chunk; plain-text toggle.
- To/Cc/Bcc with chip inputs and autocomplete from message history + team directory.
- From selector: any mailbox/alias the user can access.
- Attachments: direct upload to R2 via presigned flow through the app (Worker-mediated), per-file progress (§11), total size guard 25 MB.
- **Drafts**: autosave to D1 every 5 s after last keystroke (debounced) + on close; "Saving… / Saved HH:MM" indicator (§11). Drafts survive across devices (server-side, not localStorage).
- Reply / Reply-All / Forward set `In-Reply-To` + `References` correctly and quote the original (HTML quote block + plain-text fallback).
- **Signatures**: per-mailbox HTML signature (admin default + per-mailbox override, §13.1), appended on compose, editable per message.
- Send path: compose → `POST /api/messages/send` → row in `messages` (folder=sent-pending) + job on OUTBOUND Queue → provider call (§5.7) → success: folder=sent, store provider message ID; failure: folder stays, message flagged `send_failed` with the provider's error surfaced in UI and in the send log — **never silent** (§6/§10).

### 5.7 Sending providers (abstraction + three implementations)

**Provider interface** (the documented extension point, §13.2):

```ts
interface SendingProvider {
  id: 'resend' | 'ses' | 'cloudflare' | string;
  validateConfig(cfg): Promise<{ ok: boolean; errors: string[] }>;
  send(msg: ProviderMessage): Promise<{ providerMessageId: string }>; // throws ProviderError with user-safe message + raw detail
  requiredDns(domain): DnsRecord[];   // records the wizard must verify
  limits(): { daily?: number; monthly?: number; note: string };
}
```

`ProviderMessage`: from, to[], cc[], bcc[], subject, html, text, headers (incl. Message-ID, In-Reply-To, References), attachments (R2 keys → fetched and inlined by the provider adapter; SES uses raw MIME build).

| Provider | Config | DNS the wizard verifies | Limits surfaced in UI | Notes |
|---|---|---|---|---|
| **Resend** | API key (encrypted) + verified domain in Resend | Resend-issued DKIM (CNAME/TXT per Resend), SPF include, DMARC (§6.3) | Free tier 3,000/mo, **100/day** — wizard and provider card state this; daily counter shown | Key validated by a live API call during the wizard. Human-mail/transactional scrutiny risk noted in §15. |
| **Amazon SES** | Access key ID + secret (encrypted) + region | SES DKIM CNAMEs (3), SPF include `amazonses.com`, MAIL FROM (custom subdomain `mail.<domain>` MX + SPF) recommended | **Sandbox by default: 200/day, verified recipients only.** Wizard has an explicit sandbox step: detect sandbox via `GetAccount`, link + checklist for production-access request, re-check button. | Credentials validated via SES `GetAccount`/`GetSendQuota`. |
| **Cloudflare Email Sending** | No key — uses the `send_email` binding on the app Worker | Domain onboarded to Email Sending; DKIM/SPF records Cloudflare specifies | Requires **Workers Paid ($5/mo)** — wizard states this before selection and verifies plan capability by a test send | Beta status flagged (§15). Destination restrictions of the binding (verified addresses vs onboarded domains) are checked at wizard time against current Cloudflare docs and the exact constraint is shown to the user, not assumed. |

Per-domain provider selection: `domains.sending_provider_id` + encrypted config in `sending_providers`. Switching providers re-runs the DNS verification sub-wizard. All sends, successes, and failures are written to `send_log` (provider, message_id, status, error, latency) feeding §9 stats.

Deliverability baseline for every provider: SPF aligned, DKIM signing on, DMARC record published (`p=none` at setup with a guided path to `quarantine`/`reject`), From-domain alignment. The wizard does not let a domain finish setup without DMARC present (it can create it via the Cloudflare API, §6).

#### 5.7.1 Delivery reporting (post-send events — nothing ends at "accepted")

A send being *accepted* by the provider is not delivery. The product tracks the full lifecycle per message and reports it:

- **Event ingestion**: Resend webhooks (`email.sent`, `email.delivered`, `email.bounced`, `email.complained`, `email.delivery_delayed`) → signed endpoint `/api/provider-events/resend` (Svix signature verified). Amazon SES notifications via SNS (Bounce, Complaint, Delivery, DeliveryDelay) → `/api/provider-events/ses` (SNS signature verified; the wizard offers one-click SNS topic + subscription setup guidance). Cloudflare Email Sending exposes limited post-send events — where unavailable, status stays at `sent` and the UI says so honestly rather than implying delivery.
- **Storage**: `delivery_events` table (message_id, provider, event_type, detail/recipient, at) + a rolled-up `delivery_status` on the message row: `queued → sent → delivered | bounced | complained | delayed | failed`.
- **Mailbox UI**: every Sent message shows its delivery state (icon + label in list; full event timeline in the reading pane — accepted, delivered at time, or bounced with the provider's reason in plain language). A message that bounces also generates an inbox notification to the sender's mailbox ("Your message to X could not be delivered — reason"), like a classic delivery failure notice, so the sender learns even if they never open Sent.
- **Admin delivery report**: per domain/provider/day — sent, delivered %, bounced %, complaints, top bounce reasons, top bouncing recipient domains (feeds §9 stats). This is the report an admin checks when "emails aren't arriving".
- **Suppression list**: hard bounces and complaints auto-add the recipient to a per-domain suppression list; compose warns (and blocks by default, admin-overridable) before sending to a suppressed address again — protects the operator's provider reputation.
- **Failure at send time** (already §5.6/§5.7): provider rejection surfaces in compose + send log with the provider's exact error; queue retries 3× with backoff before dead-letter flagging. Send-time failure and post-send bounce are distinct states in UI and stats — never merged.

### 5.8 Spam & user rules

- **Inbound**: Cloudflare Email Routing performs upstream spam/virus checks; messages Cloudflare rejects never reach us. Within the app: a lightweight scorer (sender in blocklist → spam; sender in allowlist → never spam; excessive links/no-text heuristics → spam score) sets initial folder. Honest scope: this is basic filtering, not a trained classifier — documented as such.
- **User rules/filters** (`filters` table): ordered rules per mailbox — match (from contains/equals, subject contains, has attachment, to alias/tag) → action (move to folder, apply label, star, mark read, skip inbox, delete). Evaluated in the Queue consumer after threading. Managed in Settings with the micro-interaction standards of §11.
- **Block/allow lists**: per mailbox; "Block sender" one click from the reading pane (moves existing + future to spam/trash per choice).

### 5.9 Rendering safety

- All incoming HTML is sanitised against an allowlist before it ever reaches the DOM; scripts, forms, iframes (except sandboxed video embeds — v1: none), event handlers, and `javascript:` URLs are stripped.
- **Remote images blocked by default**: replaced with a placeholder + "Show images" bar (per-message, per-sender-always, or globally per admin default §13.1). This also blocks tracking pixels — stated as a feature.
- Links rewritten through a warning interstitial only for known URL-shortener/phishing patterns — v1: plain `rel="noopener noreferrer"` + visible full URL on hover. Keep simple.
- Attachments: content-type sniffing, executable types flagged with a warning banner, downloads served from R2 with `Content-Disposition: attachment` and a safe filename.
- Plain-text view toggle per message.

### 5.10 Storage quotas

- Per-mailbox quota (admin-set, default e.g. 1 GB, §13.1): usage = R2 bytes (raw + attachments) attributed per mailbox, rolled up nightly into `mailboxes.storage_bytes` (and incrementally on ingest/send).
- Warnings at 80% (banner) and 100% (compose blocked for new attachments; inbound still accepted, §5.1). Admin overview shows top consumers.

---

## 6. One-Click Automation & the Setup Wizard

### 6.1 Cloudflare connection (the one manual step)

The operator pastes **one scoped API token** once. Everything after that is API-driven; the user never opens the Cloudflare dashboard again.

**Exact token scopes** (created via Cloudflare's token template flow; the wizard shows this list with a copy-paste walkthrough):

| Scope | Permission | Why |
|---|---|---|
| Account · Workers Scripts | Edit | Verify the app + Email Worker are deployed; read plan capability |
| Account · D1 | Read | Health checks |
| Account · Email Sending | Edit | Onboard domains for Cloudflare Email Sending (only if that provider is chosen) |
| Zone · DNS | Edit | Create/verify MX, SPF, DKIM, DMARC records |
| Zone · Email Routing Rules | Edit | Enable routing, create per-mailbox + catch-all rules |
| Zone · Email Routing Addresses | Edit | Required by Email Routing APIs |
| Zone · Zone | Read | List zones, match domains to zones |

Token handling: encrypted at rest (AES-GCM, §10.2), never logged, never sent to the client after save (UI shows only last-4 + status). On save, the app runs a **permission self-test**: list zones, read one zone's DNS, read routing settings — and reports pass/fail per capability with the exact fix if a scope is missing.

Cloudflare API calls used (v4): `GET /zones`, `GET|POST /zones/:id/dns_records`, `GET|PUT /zones/:id/email/routing/settings` (enable/disable), `GET|POST /zones/:id/email/routing/rules`, catch-all via `PUT /zones/:id/email/routing/rules/catch_all`, `GET /accounts/:id/workers/scripts`, Email Sending domain endpoints per current Cloudflare Email Service docs (re-verified at build time; beta API — isolate behind one adapter module).

### 6.2 Wizard flow (first run and per added domain)

Every step follows the wizard interaction spec (§11.3): animated progress, live per-item check states, copy-to-clipboard feedback, explicit failure + recovery. Steps:

| # | Step | User does | System does (API) | What can fail → recovery |
|---|---|---|---|---|
| 0 | **First-run bootstrap** | Opens `/setup` on the fresh deploy, enters the one-time setup token (printed by the deploy flow / `SETUP_TOKEN` secret, §10.3), creates the owner account (email + OTP once a provider exists; before that, token-gated session) | Creates workspace + owner user, marks setup open until owner exists, then permanently closes the token path | Token lost → recovery via Wrangler secret reset; documented in `/deploy` docs |
| 1 | **Connect Cloudflare** | Pastes scoped API token | Self-test (§6.1), stores encrypted, lists zones | Missing scope → per-capability error naming the exact permission to add; invalid token → clear 401 message, retry in place |
| 2 | **Add domain** | Picks a zone from the list (or types a domain and is told to add it to Cloudflare first if absent) | Creates `domains` row; detects existing MX (Google/Microsoft) and **warns before overwriting** — existing mail will break; requires explicit confirmation | Domain on another provider → migration note (import is out of scope; DNS switch is the migration) |
| 3 | **Enable routing + DNS** | Clicks "Set up automatically" | Via API: enables Email Routing; writes MX records (Cloudflare's `route1/2/3.mx.cloudflare.net` set), SPF (`v=spf1 include:_spf.mx.cloudflare.net ~all`, merged with the sending provider's include in step 5), creates catch-all-off default state | DNS conflicts → shows the conflicting record, offers "replace" or "I'll fix it" with the exact record to change |
| 4 | **Verify DNS** | Waits / clicks re-check | Live per-record checklist (MX ×3, SPF, routing status) polling DNS + Cloudflare API until green (§11.3 states) | Propagation delay → step explains typical wait, keeps polling, allows "continue later" (wizard is resumable; domain sits in `setup_pending`) |
| 5 | **Choose sending provider** | Picks Resend / SES / Cloudflare Email Sending; enters keys if BYO | Validates credentials live; returns the provider's required DNS (DKIM etc.); writes those records via the Cloudflare API automatically; adds DMARC (`v=DMARC1; p=none; rua=mailto:dmarc@<domain>` → routed to a mailbox or the catch-all) | Bad key → provider's own error surfaced verbatim + fix hint; SES sandbox → dedicated sub-step (§5.7); Cloudflare provider on free plan → hard stop with the $5 Paid explanation |
| 6 | **Test send** | Enters any external address (e.g. their Gmail), clicks send test | Sends a real test email via the chosen provider; shows delivery log entry; success moment per §11.3 | Send failure → send_log error shown with provider-specific recovery (domain not verified in Resend, sandbox recipient restriction in SES, etc.) |
| 7 | **Create first mailbox** | Name + local part; optionally make it catch-all | Creates mailbox + owner membership; creates the per-mailbox routing rule via API (address → Email Worker) — or confirms catch-all rule covers it | Local-part conflict → inline error |
| 8 | **Done** | Lands in the inbox | Summary card: address, provider, limits, links to invite team + booking setup; "send yourself a test" shortcut | — |

Adding a mailbox later = step 7 only (one click + routing rule auto-created). Adding a domain later = steps 2–7. Removing a domain deletes its routing rules and DNS records it created (tracked in `dns_records_managed`) after a typed confirmation.

### 6.3 DNS record reference (what the automation writes)

| Record | Type | Value (pattern) | Owner |
|---|---|---|---|
| MX ×3 | MX | `route1.mx.cloudflare.net` (prio per Cloudflare), `route2…`, `route3…` | Email Routing |
| SPF | TXT `@` | `v=spf1 include:_spf.mx.cloudflare.net include:<provider include> ~all` (merged, single record) | Routing + provider |
| DKIM | CNAME/TXT ×1–3 | Provider-issued (Resend / SES ×3 CNAMEs / Cloudflare) | Provider |
| DMARC | TXT `_dmarc` | `v=DMARC1; p=none; rua=mailto:dmarc@<domain>` | App |
| MAIL FROM (SES, recommended) | MX + TXT on `mail.<domain>` | SES-issued | SES |

SPF merge logic and the 10-lookup limit are handled by the automation; if a pre-existing SPF exists, the wizard merges and shows a diff before writing.

---

## 7. Team, Roles, Permissions

### 7.1 Roles

| Capability | Owner | Admin | Staff |
|---|---|---|---|
| Everything below + delete workspace, rotate CF token | ✓ | — | — |
| Domains, providers, keys, settings/branding, audit log | ✓ | ✓ | — |
| Invite/deactivate staff, set roles (below own) | ✓ | ✓ | — |
| Create mailboxes | ✓ | ✓ | If `can_create_mailboxes` (default on) |
| Use mailboxes | Own + shared granted | Own + shared granted | Own + shared granted |
| Booking (own event types/links) | ✓ | ✓ | If booking feature enabled |
| View workspace stats | ✓ | ✓ | Own mailbox stats only |

### 7.2 Invites

Admin enters email → invite row (`invites`, token hashed, 7-day expiry) → invite email sent **through the product's own sending stack** (requires a configured provider + domain; if none exists yet, the UI blocks invites with "finish email setup first" and offers a copyable invite link instead). Invite acceptance sets the user's login email; first login via OTP/magic link (§10). Resend/revoke in admin. Pending invites listed with status.

### 7.3 Mailbox access matrix

`mailbox_members(mailbox_id, user_id, access)` with `access ∈ {full, read_only}` (read-only: can read/search, cannot send/delete — for shared oversight inboxes). Admin UI: grid of mailboxes × members with toggles. Shared mailboxes are ordinary mailboxes with >1 member; there is no separate "shared" type to keep the model simple. **Collision awareness**: when a member opens a thread, a lightweight presence flag (`thread_presence`, heartbeat 30 s, TTL 90 s) shows "Alex is viewing/replying" in the reading pane — best-effort, explicitly not a locking system. **Assignment**: a thread can be assigned to a member (`threads.assignee_id`) with an "Assigned to me" filter — included in P4 as it is the feature support teams actually need.

### 7.4 Audit log

`audit_log(actor, action, target_type, target_id, meta JSON, at)` written for: token changes, domain add/remove, provider/key changes, role changes, invites, mailbox create/archive, member grants, settings changes, booking feature toggles. Admin-only, read-only UI, filter by actor/action, retained indefinitely (operator's data).

---

## 8. Booking

### 8.1 Model

- **Event types** (`event_types`): owner (staff member), title, slug, duration minutes, buffer before/after, minimum notice (hours), max bookings per day, location type (`link | phone | in_person | custom`) + location value (meeting link etc.), description, public on/off, colour, custom questions (§8.4).
- **Availability** (`availability_rules`): per staff member (optionally per event type later — v1: per staff member, one default schedule + named schedules if simple), weekday, start/end minutes-after-midnight, timezone (IANA, stored per schedule). Working hours are the staff member's, in the staff member's timezone.
- **Overrides** (`availability_overrides`): per date — day off (holiday) or custom hours.
- **Bookings** (`bookings`): event type, staff, visitor name/email, start/end UTC, status (`confirmed, cancelled, rescheduled, no_show, pending` if approval mode is added later — v1 auto-confirm), visitor timezone, answers JSON, cancel token hash, reminder state.

### 8.2 Slot generation (OpenReserve model)

```
for each day in requested week (visitor view):
  host-local day window from availability_rules (host tz)
  subtract overrides (day off → none; custom hours → replace)
  generate candidate slots: window start + k*(duration+bufferAfter), respecting bufferBefore
  drop slots: starting < now + minNotice; overlapping an existing confirmed booking
              (checked again at write time — §8.3); day count >= maxPerDay
  return slot start times (UTC) → Hairline block renders them in visitor tz
```

All computation in UTC instants; conversion only at display (visitor tz on the public page, host tz in the owner calendar). DST edges are handled by doing weekday-window construction in the host timezone via `Intl` APIs and converting each candidate to UTC — with unit tests over DST transition weeks (§14 testing).

### 8.3 Double-booking protection

The UI check is advisory. The guarantee is at write: booking creation runs in a D1 transaction that re-checks overlap (`existing.start < newEnd AND existing.end > newStart` for confirmed bookings of that staff member) and inserts only if clear; on conflict the API returns `409 SLOT_TAKEN` and the Hairline block shows its taken-time recovery state (§11.4).

### 8.4 Booking form & questions

Name + email (required), notes (optional), plus per-event custom questions (`event_types.questions` JSON: label, type `text|textarea|select`, required). Answers stored on the booking and shown in the owner calendar + notification email.

### 8.5 Emails (sent through the product's own provider stack)

| Email | To | Contents |
|---|---|---|
| Confirmation | Visitor | Event, time in **visitor tz** (and host tz), location/link, .ics attached, manage link (cancel/reschedule) |
| Notification | Staff member | Same details, delivered **into their MailSuite inbox** (internal insert + normal outbound copy if they also want external — v1: inbox insert only, it is their mailbox) |
| Reminder | Visitor (+ staff copy in inbox) | Sent by Cron/Queue at configurable offsets (default 24 h and 1 h before, admin default + per-event override) |
| Cancellation / reschedule | Both parties | New state, new .ics (with `METHOD:CANCEL`/`REQUEST` as appropriate) |

Email templates are code-level (React Email-style components or string templates) with branding from §13.1 (logo, accent, app name).

### 8.6 Cancel / reschedule

Manage link carries a signed token (HMAC over booking ID + expiry, keyed by instance secret). Page shows booking, offers cancel (two-step confirm) or reschedule (re-enters the slot picker for the same event type; on success the old booking is marked `rescheduled`, a new one created, both parties emailed). No login for visitors.

### 8.7 Owner side

Bookings appear in the template calendar (colour per event type), in a Bookings list (upcoming/past/cancelled filters), with actions: cancel (emails visitor), mark no-show, copy booking link. Booking links page: per event type — public URL, QR code (client-generated), copy button (§11 feedback), enable/disable, preview. New booking also lands as a message in the owner's inbox (§8.5) so push/badge flows (§12) cover it.

---

## 9. Stats & Dashboards

**Collection**: counters incremented in the inbound consumer and outbound send path into `stats_daily(date, domain_id, mailbox_id, direction, provider, count, failures)`; storage snapshot nightly (Cron) into the same table family (`storage_bytes` per mailbox/domain). Booking counts derived from `bookings` directly.

**Admin overview** (template chart pages, re-wired): 
- Inbound vs outbound line/bar chart (7/30/90 days), per-domain toggle.
- Per-provider send success/failure table (from `send_log` rollups) with failure reasons top-5.
- Mailbox table: messages, unread, storage vs quota.
- Booking counts per staff/event type.
- **Free-tier meters** (§11): Workers requests today vs 100k, D1 storage vs 5 GB, R2 vs 10 GB — with plain-language "you are at X% of free" bars. This is a trust feature; keep it prominent.

**Per-mailbox stats** (owner app): own sent/received (30 days), storage, booking count. Nothing cross-mailbox for staff.

---

## 10. Security

### 10.1 Auth

Passwordless only: 6-digit OTP **and** magic link, both delivered by email.
- Login email must belong to an active user (or a pending invite).
- Codes: crypto-random, hashed at rest, 10-minute expiry, 5 attempts, per-email + per-IP rate limits (pattern reused from PushKit's production auth).
- Sessions: opaque token in an HTTP-only, Secure, SameSite=Lax cookie; session row in D1 with expiry + revoke; "sign out everywhere" in settings; admin can force-revoke a staff member's sessions.

### 10.2 Secrets at rest

Cloudflare API token, Resend key, SES secret: **AES-GCM encrypted** with a key derived from the `APP_SECRET` Worker secret (the PushKit pattern: per-value IV, ciphertext in D1). Secrets are write-only in the UI (entering a new value replaces; values are never returned by any API). `send_log` and audit entries record *that* a key changed, never the key.

### 10.3 The bootstrap problem (solved)

First login cannot use email OTP — no provider exists yet. Solution: **setup token**.
- Deploy sets a `SETUP_TOKEN` secret (the Deploy-to-Cloudflare flow prompts for it; the AI-agent install prompt instructs generating one and telling the operator where it is).
- `/setup` accepts the token once → creates the owner account → token path is permanently disabled (`workspaces.setup_completed_at` set; the endpoint then 404s).
- After a provider is configured (wizard step 6), the owner sets their login email and all subsequent auth is OTP/magic link. If the owner is locked out later, a documented Wrangler-secret recovery (`SETUP_TOKEN` re-set + a `RECOVERY_MODE` flag) re-opens `/setup` for owner recovery only. All of this is written up in the deploy docs (§14).

### 10.4 Application security

- All admin mutations require role check server-side + CSRF protection (SameSite + origin check on mutations).
- Rate limits: public booking endpoints (per IP, token bucket in D1/KV-free approach — use D1 counters or Workers rate-limit rules documented for operators), OTP endpoints, public availability endpoint (also cached briefly to protect D1 reads).
- Inbound abuse: Email Routing upstream filtering + §5.8. Outbound abuse: self-hosted means the operator sends with **their own** provider keys and **their own** domain reputation — the product includes sane defaults (per-provider daily counters, product never sends except user mail, booking mail, invites, and auth mail). **Hosted-version abuse controls are out of scope** (no hosted version in this plan) but the send-log + counter design does not preclude them.
- Attachment safety and HTML sanitisation per §5.9.
- Headers: CSP (strict, with the sanitised-mail rendering isolated — mail HTML renders in a sandboxed iframe with `sandbox=""` and a separate CSP), `X-Content-Type-Options`, etc., set in middleware.
- Dependencies: lockfile committed; the plan's P6 includes an `npm audit` pass and a review of every dependency that touches mail parsing/rendering.

---

## 11. Micro-Interactions Specification (Owner Priority #1)

This section is a **build requirement**, not polish. Every behaviour below is assigned to the phase that builds its surface (§14) and appears in that phase's exit criteria. The standard: Gmail/Calendly-grade responsiveness — the UI acknowledges every action within one frame, completes optimistic work instantly, and never shows a spinner where a skeleton or an optimistic update is possible.

### 11.1 Motion design tokens (mandatory)

All animation in the product uses these tokens (CSS variables + Tailwind theme extension). No ad-hoc durations.

| Token | Value | Use |
|---|---|---|
| `--dur-instant` | 80 ms | Press states, hover reveals, checkbox/toggle flips |
| `--dur-fast` | 140 ms | Row hover actions, chip add/remove, tooltip, badge count change |
| `--dur-med` | 220 ms | Pane transitions, compose open/close, drawer/sheet, wizard step change |
| `--dur-slow` | 320 ms | Page-level transitions, booking week change, success-state morphs |
| `--ease-out` | `cubic-bezier(0.22, 1, 0.36, 1)` | Entrances, pane slides, compose window |
| `--ease-in-out` | `cubic-bezier(0.65, 0, 0.35, 1)` | Step progress, week navigation |
| `--ease-spring` | `cubic-bezier(0.34, 1.4, 0.64, 1)` (subtle overshoot) | Success check stamp, badge pop, confirmation states only |
| Stagger | 24 ms per item, max 6 items | List entrances (message list first paint, slot grid) |

Rules:
- `prefers-reduced-motion: reduce` disables all non-essential motion globally (media query in the theme base): transitions become instant, no staggers, no springs. Every phase's exit criteria include a reduced-motion pass.
- Motion is transform/opacity only (no layout-property animation) to avoid jank and layout shift.
- Skeletons must match the final layout's geometry exactly — zero layout shift (CLS) between skeleton and content, in every list and pane.

### 11.2 Inbox interactions

| Behaviour | Spec |
|---|---|
| Optimistic actions | Archive, star, mark read/unread, move-to-folder, label, delete apply **instantly** in the UI; the row animates out (`--dur-fast`, fade+collapse). Server failure → row restores in place + error toast with Retry. |
| Undo | Archive/delete/move show an undo toast (5 s, §11.5) — Undo restores rows to their exact prior positions. |
| Hover actions | On pointer devices, row hover reveals quick actions (archive, trash, mark read, snooze-less) at `--dur-instant`; hidden on touch (swipe instead). Focus-within reveals them for keyboard users. |
| Selection | Checkbox appears on hover/focus; shift-click range select; selection count + bulk bar slides down (`--dur-med`); Esc clears. |
| Swipe (touch) | Row swipe-right = archive, swipe-left = trash, with colour/icon reveal under the row and a haptic-style snap at threshold; partial swipe springs back (`--ease-out`). |
| Drag & drop | Messages (single or selection) draggable onto folders/labels in the nav; drop target highlights, dragged rows render as a stacked ghost with count badge; drop animates into the target. Keyboard alternative: `v` move menu (below). |
| Keyboard shortcuts | Gmail set: `j/k` navigate, `x` select, `e` archive, `#` delete, `s` star, `r` reply, `a` reply-all, `f` forward, `v` move, `l` label, `u` back to list, `?` opens the shortcut map. Visible feedback: focused row outline moves with `--dur-fast` scroll-into-view; action flashes the row. Shortcuts disabled while composing/typing. Shortcut map is a real dialog, linked from settings. |
| Three-pane transitions | Selecting a thread cross-fades/slides the reading pane content (`--dur-med`, `--ease-out`); pane resizing is direct-manipulation with no transition; collapsing the nav animates width once (`--dur-med`). |
| Reading pane load | Cached thread renders instantly; uncached shows a skeleton matching the message layout (header lines + body blocks) — never a centred spinner. Images-blocked bar slides in with the message, not after. |
| Unread badges | Counts update locally on every optimistic action and on push/poll arrival (§12) with a subtle badge pop (`--dur-fast` + `--ease-spring` on increase only). No full-list refetch for count changes. |
| New mail arrival | If the user is at the top of the inbox: a slim "3 new messages" pill slides in at the top of the list (does not auto-insert under the user's eyes); click scrolls + inserts with stagger. If scrolled down: badge counts only. |
| Search-as-you-type | Input debounces 250 ms; previous results stay visible (dimmed 60%) while fetching; result count + filter chips update in place; empty state (§11.6) when zero. Query-syntax errors (bad `before:` date) show an inline hint, not a toast. |
| Pull-to-refresh | Mobile/PWA list supports pull-to-refresh with the standard spinner-at-threshold behaviour; refresh merges, preserving scroll and selection. |
| Compose window | Opens as a window anchored bottom-right (desktop) / full-screen sheet (mobile) with `--dur-med` scale+fade from the Compose button's corner. Close with unsaved changes → saves draft silently + "Draft saved" toast (no confirm dialog). Minimize collapses to a title bar chip. |
| Autosave indicator | In the compose header: "Saving…" (with subtle pulse) while the request is in flight → "Saved 14:32" static. Never blocks typing. Failure → "Couldn't save — retrying" state that keeps the draft in memory/localStorage as a last-resort backup. |
| Send feedback | Send button: idle → sending (spinner in button, fields lock) → success: compose window closes with a success toast "**Message sent** · Undo" (undo within 5 s holds the send — implemented as a delayed dispatch: the OUTBOUND job is created with a 5 s delay; undo cancels the job before it fires). Failure: window stays open, error banner inside compose with the provider's reason + "Edit provider settings" link for admins. |
| Attachments | Per-file progress bar in the compose attachment row (real upload progress), per-file remove with `--dur-fast` collapse, failed file shows inline retry. In reading pane, attachment chips show type icon + size; download has no interstitial. |
| Recipient chips | Chips animate in (`--dur-fast` scale from 0.95), invalid address shakes the input (`--dur-fast` x-offset keyframes) + red underline; backspace on empty input highlights last chip, second backspace removes. |
| Presence/assignment | "Alex is replying…" indicator fades in/out in the reading pane header; assignment changes animate the assignee avatar swap. |

### 11.3 Wizard interactions

| Behaviour | Spec |
|---|---|
| Step progress | Horizontal stepper; completed steps get a filled check (spring pop, `--ease-spring`), the active step pulses subtly; moving forward slides content (`--dur-med`, `--ease-in-out`), back is instant-slide reverse. Steps are resumable — leaving and returning restores exact state. |
| DNS check states | Each record row has four states with distinct visuals: **pending** (grey dot), **checking** (spinner + record value skeleton), **found/correct** (green check, row flash green tint once), **wrong/missing** (red ✗ + the found-vs-expected diff shown + shake on first failure only). Checks poll automatically every 10 s while the step is open; a manual "Re-check now" button exists. When all rows go green, the Continue button enables with a subtle highlight pulse — the step's success moment. |
| Copy-to-clipboard | Every copyable value (records, booking links, invite links) uses the same pattern: click → icon morphs to check + "Copied" tooltip for 1.6 s. No toast for copies. |
| Test-email success | Sending the test produces a dedicated success state: animated check + "Test email sent to you@gmail.com — check your inbox" + the send-log entry inline. Failure shows the provider error in a red panel with the specific fix link (§6.2 step 6). |
| Token paste | Pasting the Cloudflare token triggers validation on paste-complete (debounced); per-capability results appear as a checklist animating in one by one. |

### 11.4 Booking interactions

| Surface | Spec |
|---|---|
| Public page — slot pick | Selecting a day animates the slot grid in (stagger 24 ms); selecting a time marks it with a filled state and morphs the surface to the details form (Hairline block behaviour, `--dur-slow`); the chosen time stays visible on the summary "ticket" throughout. |
| Public page — week navigation | Week change slides the grid horizontally (`--dur-med`, direction-aware); past/loading weeks show slot-shaped skeletons in the exact grid positions. |
| Public page — submit | Button shows progress; success is a full confirmation state (spring check stamp per the Hairline block) with .ics/Google buttons; a taken slot returns `409` → the block returns to the slot grid with the taken time removed and a plain-language notice (§8.3). |
| Public page — manage | Cancel is two-step (button → confirm state on the same button), then a calm cancelled state with "book again" link. Reschedule reuses the slot picker with the current booking shown as a banner. |
| Owner calendar | Booking events hover-lift slightly with a shadow; clicking opens a popover (not a page change) with visitor details + actions (cancel, no-show, copy manage link). If Full Calendar is adopted: drag-to-reschedule shows a live ghost + conflict tint (red) when dragged over a busy slot, and dropping on a conflict snaps back with a shake + toast. |
| Bookings list | Status changes (cancel/no-show) are optimistic with undo toast; new bookings arriving while the page is open appear via the "new" pill pattern, not a reload. |

### 11.5 Global interaction rules

- **Toasts**: bottom-left on desktop, bottom-centre on mobile; max 3 stacked; auto-dismiss 5 s (errors persist until dismissed); every destructive toast carries Undo when the action is reversible; toasts never contain the only copy of an error — errors also appear inline where the action happened.
- **Buttons**: press = scale 0.98 + brightness shift at `--dur-instant`; disabled states are visibly disabled (not just non-functional); async buttons swap to an in-button spinner without width change (fixed min-width) to prevent layout shift.
- **Focus**: a single focus-ring style (2 px accent outline, offset 2 px) on every interactive element, keyboard-visible only (`:focus-visible`); focus is never removed without replacement.
- **Page transitions**: route changes cross-fade content at `--dur-fast` with the shell (nav/header) static; skeletons for data regions per §11.1.
- **Empty states** (§11.6) and **error states** are designed components, not text strings.
- **Dark/light**: every interaction state (hover, press, skeleton, toast) is defined in both themes from the same tokens; no state may rely on colour alone (icons/labels accompany colour).

### 11.6 Empty states

Each empty view ships with: a small spot illustration (inline SVG, theme-aware, drawn for this product — no stock/AI art), one line of plain explanation, and one primary action. Required instances: empty inbox ("You're all caught up" + Compose), empty folder, no search results (with "clear filters" action), no mailboxes yet (→ wizard), no bookings yet (→ copy your link), no event types (→ create), no team members (→ invite), spam folder empty. Empty states are exit-criteria items in their phases.

---

## 12. Inbox PWA

The mailbox owner app ships as an **installable PWA** from P2 onward (manifest + icons early, offline behaviour layered in P4).

### 12.1 Installability

- Web app manifest: name/short name from branding settings (§13.1), `display: standalone`, theme/background colours from the active theme tokens, icons (192/512 + maskable) generated from the workspace logo with a product-default fallback.
- Install prompts: an in-app "Install app" item (settings + a dismissible banner for staff on mobile) using `beforeinstallprompt` where available and manual instructions for iOS Safari (Share → Add to Home Screen). Admin can see which staff have been shown the prompt (not whether they installed — the platform doesn't reliably expose that; don't fake it).

### 12.2 Service worker strategy

- Framework: a small hand-rolled service worker (or `serwist` if it fits the OpenNext build at build time — decision in P2, hand-rolled is the fallback and is sufficient).
- **App shell**: precache on install (shell JS/CSS, icons, offline page). Versioned caches, activate-cleanup.
- **Mail data**: runtime cache, *network-first* for message lists and thread reads (fresh when online), falling back to cache when offline. Cached mail is the user's own mailbox data on their own device — the cache is cleared on logout, and the settings page shows cache size with a "Clear offline data" button.
- **Never cached**: admin panel, API responses containing secrets/settings, public booking pages (they must always show live availability).

### 12.3 Offline behaviour (with honest limits)

- **Reading**: threads already loaded (list pages visited + threads opened) are readable offline, clearly badged "You're offline — showing saved mail". Attachments are available offline only if previously downloaded (no bulk attachment prefetch).
- **Compose offline**: composing works; on Send, the message is stored in an outbox (IndexedDB) and sent automatically on reconnect (`BackgroundSync` where supported; otherwise on next app open/online event). The compose UI states "Will send when you're back online". **Limits, stated in-product**: offline send is best-effort — if the user never reopens the app, it never sends; the outbox is per-device and does not sync. Drafts autosave locally offline and merge to server drafts on reconnect (server copy wins on conflict, local kept as a recovered draft — no silent loss).
- **Actions offline** (archive/star): queued and replayed on reconnect; conflicts resolve last-write-wins. This is P4 scope; P2–P3 PWA is install + shell + read cache only.

### 12.4 Badge & notifications

- **App badge**: unread count via the Badging API (`navigator.setAppBadge`) updated wherever the in-app badge updates (§11.2), cleared on read-all. Unsupported platforms degrade silently.
- **New-mail push**: Web Push with VAPID — **the same approach the owner already built and operates in PushKit** (RFC 8291/8292 encryption, service-worker `push` handler, subscription stored per user/device). The plan reuses that implementation pattern (fresh code in this repo, or a shared internal package if the owner chooses). Push payload: sender + subject snippet only (no body), click opens the thread. Per-user settings: off / shared mailboxes only / all mail; quiet respect for OS-level denial. Booking notifications (new booking, cancellation) use the same channel.
- **Shortcuts**: manifest shortcuts — *Compose* (`/app/inbox?compose=1`), *Bookings* (`/app/bookings`), *Search*.

### 12.5 Desktop vs mobile differences

| | Mobile | Desktop |
|---|---|---|
| Layout | Single-pane list → thread as a pushed view with back gesture/button; compose full-screen | Three-pane; compose window |
| Gestures | Swipe actions, pull-to-refresh (§11.2) | Hover actions, keyboard shortcuts, drag & drop |
| Install | Banner + settings prompt | Settings prompt only (no banner) |
| Push | Primary new-mail channel | Optional; badge + in-app pill usually enough |

---

## 13. Customization — Two Levels

### 13.1 Level 1: Admin settings UI (for non-technical users)

Everything below is a settings screen — no code, no redeploy. Stored in a `settings` key/value table (workspace-scoped), read through one cached config module.

| Group | Settings |
|---|---|
| Branding | App name, logo upload (R2, shown in app, emails, booking page, PWA manifest), favicon, accent colour (picker over the shadcn token palette + custom hex), default theme (light/dark/system) for new users |
| Email defaults | Default sending provider per domain (also §5.7), default signature/footer (HTML, applied to new mailboxes), **enforced domain footer** (separate from personal signatures: an admin-set HTML footer/disclaimer appended to ALL outbound mail on the domain at send time — staff cannot edit or remove it; per-domain on/off; rendered below the sender's signature), remote-image blocking default (block/allow), plus-addressing on/off display in docs |
| Quotas & retention | Per-mailbox storage quota default + per-mailbox overrides, trash auto-purge days, spam retention days, draft cleanup days |
| Features | Booking on/off (hides all booking UI + disables public pages), catch-all on/off per domain, shared mailboxes on/off, staff mailbox creation on/off, web push notifications on/off, custom CSS on/off (§13.2) |
| Booking page | Logo, accent colour, welcome text, staff page header text — the public page rebrands fully from these fields |
| Locale | Default timezone, default language (v1 ships English UI; the setting exists and is stored, additional locales are a post-launch item — stated honestly in the UI) |
| Custom CSS | A single admin-only textarea; CSS is scoped under a wrapper class, sanitised (no `</style>` breakout, no external `@import` URLs except fonts the admin whitelists), applied to the owner app + public booking page. Ships with a plain warning: "Custom CSS can break your layout. This is for you or your developer." (§13.2 safety note) |

### 13.2 Level 2: Developer freedom (the code is theirs)

The product is MIT open source; nothing in the design locks a developer out:

- **Theming**: full Tailwind v4 + shadcn CSS-variable token system; re-theme by editing tokens — the admin accent picker writes the same variables a dev can set in code.
- **Config**: all infrastructure config via `wrangler.jsonc` + environment secrets (documented table: `APP_SECRET`, `SETUP_TOKEN`, binding names). No config is *only* reachable in the UI; every §13.1 setting has a documented default in code.
- **Extension points (documented in `docs/extending.md`)**:
  - *Sending providers*: implement the `SendingProvider` interface (§5.7), register in the provider registry — a new provider is one file + registry entry.
  - *Webhooks*: outbound webhooks for `mail.received`, `mail.sent`, `booking.created`, `booking.cancelled` (HMAC-signed, configured in admin; delivery via Queue with retries) — the integration seam for Zapier/n8n/custom code.
  - *API*: the owner app is built on the product's own JSON API (`/api/...` with session auth); a personal API token (settings → developer) allows scripted access to messages/bookings for the token owner's mailboxes. API surface documented in OpenAPI-ish markdown in the repo.
- **Custom CSS injection** (§13.1) is the bridge: a non-dev admin can paste CSS a dev wrote for them.
- Statement for docs/README: *"The settings screen covers day-to-day changes. Everything else is code you own — there is no plugin paywall, no pro tier, and no part of this product phones home."* (Also literally true: **no telemetry** is collected by the product.)

---

## 14. Data Model, Queues, Cron

### 14.1 D1 schema sketch

Conventions: `id` = UUID text PK; timestamps = ISO-8601 UTC text (or epoch ms — pick epoch ms at build, one convention everywhere); soft-delete where noted. Migrations numbered, Drizzle or hand-written SQL (PushKit uses hand-written migrations — keep the same habit).

| Table | Key columns |
|---|---|
| `workspaces` | id, name, setup_completed_at, created_at (v1: exactly one row) |
| `users` | id, email (unique), name, role (`owner/admin/staff`), status (`active/invited/disabled`), can_create_mailboxes, last_login_at |
| `sessions` | id (hashed token), user_id, expires_at, user_agent, ip, created_at |
| `otp_codes` | id, email, code_hash, purpose (`login/invite`), expires_at, attempts |
| `invites` | id, email, role, token_hash, invited_by, expires_at, accepted_at |
| `cf_connection` | id, account_id, token_enc, token_last4, zones_cache JSON, selftest JSON, updated_at |
| `domains` | id, zone_id, domain, status (`setup_pending/active/suspended`), routing_enabled, catch_all_mailbox_id, sending_provider_id, dmarc_policy, created_at |
| `dns_records_managed` | id, domain_id, cf_record_id, type, name, purpose — so removal cleans up exactly what we created |
| `sending_providers` | id, domain_id, provider (`resend/ses/cloudflare`), config_enc (JSON, encrypted), status (`unverified/verified/failing`), last_error, daily_counter, counter_date |
| `send_log` | id, message_id, provider, provider_message_id, status, error, latency_ms, at |
| `mailboxes` | id, domain_id, local_part, address (generated, unique), display_name, kind (`personal/shared` — informational), is_catch_all, signature_html, quota_bytes, storage_bytes, status |
| `mailbox_members` | mailbox_id, user_id, access (`full/read_only`), PK(mailbox_id, user_id) |
| `aliases` | id, domain_id, local_part, address, target_mailbox_id |
| `threads` | id, mailbox_id, subject_norm, last_message_at, message_count, unread_count, assignee_id, is_archived (derived from folder of latest — keep denormalised carefully) |
| `messages` | id, mailbox_id, thread_id, folder, direction (`in/out`), message_id_hdr, in_reply_to, references JSON, from_name, from_address, to_json, cc_json, subject, snippet, body_text, body_html_key (R2) or inline for small bodies (decision: bodies >32 KB → R2; smaller inline in D1 for read speed), has_attachments, is_starred, is_read, spam_score, size_bytes, r2_raw_key, received_at, sent_at, send_status |
| `messages_fts` | FTS5(subject, from_name, body_text, content=messages) — P4 |
| `attachments` | id, message_id, filename, content_type, size_bytes, r2_key |
| `labels` | id, mailbox_id, name, colour |
| `message_labels` | message_id, label_id |
| `filters` | id, mailbox_id, priority, match_json, actions_json, enabled |
| `mailbox_counters` | mailbox_id, folder, unread, total — maintained transactionally |
| `thread_presence` | thread_id, user_id, state (`viewing/replying`), heartbeat_at (TTL by query) |
| `push_subscriptions` | id, user_id, endpoint, keys JSON, created_at (PushKit pattern) |
| `webhooks` | id, url, events JSON, secret_enc, enabled |
| `webhook_deliveries` | id, webhook_id, event, payload_key, status, attempts, next_retry_at |
| `event_types` | id, user_id, title, slug, duration_min, buffer_before, buffer_after, min_notice_h, max_per_day, location_type, location_value, description, questions JSON, is_public, colour |
| `availability_schedules` | id, user_id, name, timezone, is_default |
| `availability_rules` | id, schedule_id, weekday (0–6), start_min, end_min |
| `availability_overrides` | id, schedule_id, date, kind (`off/custom`), start_min, end_min |
| `bookings` | id, event_type_id, user_id (staff), visitor_name, visitor_email, start_at, end_at, visitor_tz, status, answers JSON, notes, cancel_token_hash, reminders_sent JSON, created_at |
| `stats_daily` | date, domain_id, mailbox_id, direction, provider, count, failures, storage_bytes — PK(date, domain_id, mailbox_id, direction, provider) |
| `audit_log` | id, actor_id, action, target_type, target_id, meta JSON, at |
| `settings` | key, value JSON (workspace scope) |

Indexes (minimum): `messages(mailbox_id, folder, received_at DESC)`, `messages(thread_id)`, `messages(mailbox_id, from_address)`, `bookings(user_id, start_at)`, `bookings(event_type_id, start_at)`, unique `mailboxes(address)`, unique `aliases(address)`.

### 14.2 R2 layout

```
raw/<domain>/<yyyy-mm>/<messageId>.eml        inbound raw (immutable)
att/<messageId>/<index>-<safeFilename>        attachments (in + out)
body/<messageId>.html                         large HTML bodies (if not inline)
brand/<workspaceId>/logo.<ext>                branding assets
export/<workspaceId>/<exportId>.zip           admin exports (generated, expiring)
```

All reads via the app Worker (auth-checked); no public R2 URLs. Signed/temporary access is not needed — the Worker streams after an auth + membership check.

### 14.3 Queues

| Queue | Producer | Consumer job |
|---|---|---|
| `INBOUND` | Email Worker | Parse, thread, store, filter, counters, webhooks (§5.1) |
| `OUTBOUND` | Send API, booking engine, invites, auth | Provider send (with the 5-second undo delay support — delayed messages), send_log, failure flagging; retries: 3 attempts, exponential backoff, then dead-letter flag on the message |
| `REMINDERS` | Cron scheduler (enqueue due reminders) + booking creation | Booking reminder emails, webhook deliveries + retries |

### 14.4 Cron Triggers

| Schedule | Job |
|---|---|
| Every 15 min | Enqueue due booking reminders (24 h / 1 h windows) |
| Hourly | Webhook delivery retries due; thread_presence cleanup |
| Daily 03:00 UTC | Stats rollup finalisation, storage recalculation per mailbox, trash purge past retention, spam purge, expired drafts cleanup, expired OTP/invite/session cleanup |

---

## 15. Capacity Math (Cloudflare Free Tier)

Free-tier limits (per Cloudflare's published limits; re-verify at build time):

| Resource | Free limit |
|---|---|
| Workers requests | 100,000 / day |
| Workers CPU | 10 ms / invocation (free) — parsing is Queue-side and batched small; the Email Worker itself is trivial |
| D1 reads / writes | 5M rows read / 100k rows written per day; 5 GB total storage |
| R2 storage | 10 GB free; egress free |
| Queues | 10,000 operations / day (free) — see wall #2 |
| Email Routing | Free; per-message size ~25 MB |

**Per-email cost accounting** (the numbers the whole model stands on):
- Inbound email ≈ 1 Email Worker invocation + 1 Queue op + consumer work: ~6–10 D1 writes (message, thread update, counters, stats, FTS in P4 adds ~2) + ~15 D1 reads.
- Outbound email ≈ 1 API request + 1 Queue op + ~4 D1 writes.
- Inbox page view ≈ 1–3 Worker requests + ~50–200 D1 reads (list + counts).

**Realistic free-tier capacity**: ~**3,000–5,000 inbound emails/day** and similar outbound before the **Queues free operations (10k/day)** and **D1 writes (100k/day)** become the binding constraints — in practice that is a team of **10–40 active mailboxes** with normal business volume (50–150 mails/mailbox/day), plus dashboard/booking traffic inside the 100k requests/day. Storage: at ~75 KB average raw+attachments per mail, 10 GB R2 ≈ 130k+ stored emails; D1 5 GB with the 100 KB body-index cap ≈ tens of thousands of indexed messages — storage is a *months-later* wall, throughput is the *first* wall.

**Walls, in order:**
1. **Queues ops (10k/day free)** — first wall for mail-heavy instances.
2. **D1 writes (100k/day)** — spam floods hit this; the inbound scorer drops obvious junk before full writes where safe.
3. **Workers requests (100k/day)** — dashboard + public booking polling.
4. **D1 storage 5 GB** — FTS index growth; mitigated by the body cap and retention settings.
5. **R2 10 GB** — attachment-heavy mailboxes; quota system (§5.10) keeps this visible per mailbox.

**What Workers Paid ($5/mo) unlocks**: 10M requests/mo included, far higher D1 read/write allowances (25B reads / 50M writes per month included at the time of writing — re-verify), Queues at 1M ops/mo included, longer CPU — i.e. roughly **two orders of magnitude** of headroom, plus it is **required for Cloudflare Email Sending**. The admin free-tier meters (§9) tell the operator exactly when they're approaching a wall and what the $5 changes. Self-hosters choose their own plan; the product never requires Paid unless the Cloudflare sending provider is selected.

---

## 16. Risks, Open Questions, Out of Scope

### 16.1 Risks & open questions for the owner

| # | Item | Detail / decision needed |
|---|---|---|
| R1 | **Name** | "MailSuite" is a placeholder. Check GitHub/npm/trademark/domain before P0 ends; rename = config change (§13) if done early. Owner decision. |
| R2 | **Resend usage scrutiny** | Resend is positioned for transactional mail; sustained human mailbox sending may attract account review. Mitigations already in plan: SES and Cloudflare providers are first-class equals, wizard presents all three neutrally, docs state the consideration plainly. Owner accepts this residual risk. |
| R3 | **SES sandbox** | New SES accounts are sandboxed (200/day, verified recipients). The wizard handles detection + production-access guidance, but approval is AWS's timeline (often ~24 h, sometimes denied). Docs must set expectations. |
| R4 | **Cloudflare Email Sending is beta** | API and sending restrictions may change; the provider is isolated behind the adapter (§5.7) and one Cloudflare-API adapter module so changes land in one place. If the beta's destination restrictions make general sending impossible at build time, P3 ships Resend+SES and the Cloudflare provider lands when the beta allows — the wizard already treats provider availability as a checked capability, not an assumption. |
| R5 | **D1 search quality** | FTS5 gives solid keyword search, not Gmail-class relevance/fuzziness (§5.5). Accepted and documented; revisit only with real user complaints. |
| R6 | **Single-workspace boundary** | One instance = one team. There is no multi-tenancy; a second team deploys a second instance. This is a deliberate product boundary (keeps the free-tier math and the security model simple) and is stated on the landing page to avoid wrong-fit installs. |
| R7 | **Email Worker name stability** | Routing rules target the Email Worker by name; renaming it post-setup breaks routing. The deploy docs fix the name (`<app>-email`) and the admin health check verifies the target exists. |
| R8 | **Deliverability is the operator's** | SPF/DKIM/DMARC are automated, but IP/domain reputation belongs to the operator's provider account. Docs include a plain-language deliverability guide; the product must never promise inbox placement. |
| R9 | **Template licence/provenance** | The base template is free/open-source per its repo; P0 includes verifying its licence file and vendoring it properly (attribution if required) before building on it. Same check for the Hairline block's terms (free via its registry) and Full Calendar (MIT, confirmed). |

### 16.2 Explicitly out of scope (each with its "possible later")

| Out of scope | Possible later |
|---|---|
| File drive / attachments library | Later: an attachments browser over existing R2 data is cheap once §5 exists |
| Full calendar app; two-way Google/Outlook calendar sync | Later: one-way .ics feed of bookings is a small add; two-way sync is a different product |
| IMAP / POP / SMTP-submission access (desktop clients) | Later only via a separate gateway service; not on Workers — parked indefinitely |
| Native mobile apps | The PWA (§12) is the mobile answer for this product |
| AI features (summaries, smart reply, agents) | Later: optional, BYO-key, off by default if ever added |
| Multi-workspace / hosted SaaS version | Later: would be a separate tenancy + abuse-control project (§10.4 notes the seams) |
| Email import (Gmail Takeout / .mbox) | Later: an importer fits the inbound pipeline shape (R2 + Queue) — plausible first post-launch feature |
| Custom domains for the app itself beyond Workers domains | Operator's Cloudflare handles it; docs only |
| Newsletters / bulk sending | Never in this product — it is a mailbox product, and bulk sending endangers the operator's domain |

---

## 17. Build Phases

Solo-developer estimates assume the owner's demonstrated pace on the same stack (PushKit). Every phase ends only when **all** its exit criteria pass. Micro-interactions are built with their surface in the same phase — there is no final "polish phase" (P6 is hardening of what exists, not first-time polish).

### P0 — Foundation, auth, admin shell (1 week)

Scope: vendor the base template (licence check R9), strip demo data progressively; OpenNext + Wrangler config with all bindings; D1 migration system + schema batch 1 (`workspaces, users, sessions, otp_codes, invites, settings, audit_log`); `APP_SECRET` AES-GCM secret module; setup-token bootstrap + `/setup` (§10.3); OTP/magic-link auth (with a dev-mail sink until P3 provides real sending — auth mail initially sent via a temporary direct Resend key from env, replaced by the provider stack in P3; the bootstrap flow must not depend on it: setup token covers first access); admin shell with role guards; branding settings read path (§13.1 config module) with app name/logo applied to the shell; motion token system (§11.1) wired into the Tailwind theme + reduced-motion base.
Exit criteria:
- [ ] Fresh deploy to a test Cloudflare account completes; `/setup` with the setup token creates the owner; token path then 404s
- [ ] Owner can log in/out; session revoke works; role guard blocks staff from `(admin)`
- [ ] Migrations apply cleanly to a fresh D1 and re-apply idempotently
- [ ] Motion tokens exist as CSS variables; a demo page shows every token duration/easing; reduced-motion media query demonstrably flattens them
- [ ] Template licence verified and recorded in `THIRD_PARTY.md`; name-collision check (R1) done or explicitly deferred by owner with a date

### P1 — Wizard, domains, one-click routing (1.5 weeks)

Scope: Cloudflare connection (token save/self-test, §6.1); domain add flow; routing enable + MX/SPF automation + per-mailbox/catch-all rule management; DNS verification engine (polling, per-record states); mailbox creation (admin) with routing-rule creation; wizard UI per §6.2 steps 0–4 and 7–8 (provider steps stubbed to "coming in P3" state that still lets setup complete with routing-only domains — receiving works before sending exists); all §11.3 wizard interactions; §11.6 empty states for domains/mailboxes.
Exit criteria:
- [ ] On a real domain in a test Cloudflare account: paste token → add domain → routing live, all DNS checks green, **without opening the Cloudflare dashboard**
- [ ] Existing-MX warning fires on a domain with Google MX and requires confirmation
- [ ] Creating a mailbox creates its routing rule via API (verified in Cloudflare API response); deleting cleans up rules + managed DNS records
- [ ] Wizard survives abandon-and-resume at every step; every failure state in §6.2 has been triggered in testing and shows its recovery
- [ ] DNS check UI passes through all four states (§11.3) with correct motion; copy buttons give the morph-check feedback

### P2 — Receiving pipeline + inbox read (2 weeks)

Scope: Email Worker; INBOUND Queue consumer (parse, thread, store, counters); R2 raw/attachment storage; inbox three-pane UI on the template mail shell per the shadcn Mail model; folder views, thread reading, attachment download, HTML sanitisation + remote-image blocking (§5.9); basic search (LIKE phase, §5.5); unread counters + new-mail pill; PWA installability (manifest from branding, icons, service-worker shell precache, §12.1–12.2); the §11.2 read-path interactions (pane transitions, skeletons, hover actions on read-only actions, keyboard navigation of the list, empty states).
Exit criteria:
- [ ] Test matrix (§18) inbound: mail from Gmail, Outlook, Yahoo lands threaded correctly, attachments intact, HTML sanitised, remote images blocked
- [ ] 500-message seed mailbox: list scrolls smoothly, thread open <300 ms perceived (skeleton rules honoured), zero layout shift skeleton→content
- [ ] Catch-all and plus-addressed and alias mail all deliver to the right mailbox
- [ ] PWA installs on Android + iOS with correct name/icons; offline reload shows the shell + cached list
- [ ] Keyboard navigation (`j/k/x/?`) works end-to-end; reduced-motion pass done for inbox surfaces

### P3 — Sending: three providers + compose (2 weeks)

Scope: provider abstraction + Resend, SES, Cloudflare adapters (§5.7); wizard steps 5–6 (provider select, DNS auto-write, verify, test send); TipTap compose with drafts autosave, chips, attachments upload, signatures; reply/reply-all/forward headers; OUTBOUND Queue with undo-delay send, retries, send_log; failure surfacing everywhere (§5.6); auth mail (OTP/invites) migrated onto the provider stack; §11.2 compose/send interactions in full (autosave indicator, send states + undo, attachment progress, chip animations); provider daily-limit counters.
Exit criteria:
- [ ] Each provider passes the outbound test matrix (§18) on a real domain: Gmail/Outlook/Yahoo receive, SPF+DKIM+DMARC all `pass` in headers
- [ ] SES sandbox state is detected and the wizard blocks with the production-access checklist; Resend 100/day free limit is displayed from the counter
- [ ] Send failure (bad key revoked mid-test) surfaces in compose + send log with the provider's message — nothing fails silently
- [ ] Undo-send actually prevents delivery when clicked within the window
- [ ] Drafts autosave indicator cycles Saving→Saved; a draft opened on a second device matches

### P4 — Team depth: shared mailboxes, filters, search, PWA offline (1.5 weeks)

Scope: invites end-to-end; access matrix UI; read-only access; assignment + presence (§7.3); filters/rules engine + block/allow (§5.8); FTS5 search + query syntax (§5.5); labels full CRUD; quotas + warnings (§5.10); webhooks (§13.2) with delivery queue; PWA offline layer (§12.3: offline read cache management, offline compose outbox + replay, offline action queue) + app badge + **web push (PushKit pattern)** for new mail/bookings (§12.4); admin settings UI completed for all §13.1 groups incl. custom CSS; remaining §11 interactions (drag & drop to folders/labels, swipe actions, pull-to-refresh).
Exit criteria:
- [ ] Two-user test: shared mailbox with one full + one read-only member behaves per matrix; presence + assignment visible
- [ ] A filter rule set (5 representative rules) files mail correctly in the consumer; block-sender works from the reading pane in one click
- [ ] FTS search over the 500-message seed returns correct results for `from:`, `has:attachment`, date filters in <500 ms
- [ ] Offline: read cached thread, compose + send queued, reconnect → mail delivered; badge count matches unread; push arrives on a real Android device for new mail
- [ ] Custom CSS setting visibly re-skins a component and survives the sanitiser rules; every §13.1 setting round-trips through the UI

### P5 — Booking complete (1.5 weeks)

Scope: event types CRUD + custom questions; availability schedules + overrides UI (on the template calendar shell); slot engine (§8.2) with DST unit tests; public pages `/book/...` with the **Hairline Booking block** wired via `getSlots`/`onBook`; booking write with transactional conflict check (§8.3); confirmation/notification/reminder emails (.ics, Google link) via OUTBOUND/REMINDERS; manage page (cancel/reschedule, signed tokens); owner bookings list + calendar display + link management (copy/QR/preview); booking interactions per §11.4; booking branding from §13.1; booking stats (§9).
Exit criteria:
- [ ] End-to-end on a public URL: visitor in a different timezone books → slot correct in both timezones → both emails arrive with valid .ics → booking shows in owner calendar
- [ ] Race test: two simultaneous bookings for the last slot → exactly one succeeds, the other gets the taken-slot recovery
- [ ] Cancel via manage link frees the slot immediately and emails both parties; reschedule creates the new booking and cancels the old
- [ ] Reminders fire at both offsets in a compressed-time test
- [ ] DST week (spring forward) slot generation matches hand-computed expectations; day-off override removes all slots

### P6 — Stats, hardening, docs, launch (1.5 weeks)

Scope: stats dashboards complete (§9) incl. free-tier meters; audit log UI; backup/export; security pass (§10.4 checklist, `npm audit`, CSP review, rate limits on public endpoints); performance pass (bundle: TipTap and other heavy chunks lazy; list virtualisation if the 500-message test needs it); full §11 audit — every surface re-checked against §11.2–11.5, reduced-motion and both themes; docs: README (Deploy button + AI-agent install prompt, §19), `/deploy` guide pages in the app (PushKit pattern), `docs/extending.md` (§13.2), deliverability guide, operator runbook (locked-out recovery, token rotation, backup restore); launch assets (§19).
Exit criteria:
- [ ] §18 full test matrix green on a fresh instance deployed only from the README instructions (by a clean account, following the docs literally)
- [ ] Free-tier meters show plausible numbers against a load test (1,000 inbound + 500 outbound in a day)
- [ ] Security checklist signed off item by item; no secret appears in any API response or log (grep-verified)
- [ ] Docs complete: a new operator can go from zero to sending/receiving/booking without reading source
- [ ] Repo is public-ready: licence, `THIRD_PARTY.md`, contributing note, issue templates

**Total: ≈ 11 weeks solo** (P0 1 + P1 1.5 + P2 2 + P3 2 + P4 1.5 + P5 1.5 + P6 1.5), with P5 (booking) able to slip independently — email can launch without it, booking follows. That sequencing is deliberate: the email core is the product; booking is the differentiator that must not delay it.

---

## 18. Testing Strategy

| Layer | What | When |
|---|---|---|
| Unit | Threading resolution, slot generation (incl. DST weeks, buffers, overrides), SPF merge, filter matching, sanitiser cases, token/crypto round-trips | Every phase; slot + threading suites are blocking |
| D1 smoke | Migrations on a fresh local D1; consumer pipeline against fixture `.eml` files (a committed corpus: plain, HTML-heavy, multi-attachment, malformed MIME, non-UTF8, huge) | P2 onward, in CI-style script |
| Live send/receive matrix | Real accounts: Gmail → us, Outlook → us, Yahoo → us, us → Gmail/Outlook/Yahoo per provider (9 outbound cells at P3); check threading, headers (`Authentication-Results` all pass), rendering, attachment integrity | P2 (inbound), P3 (outbound, per provider), P6 (full) |
| Concurrency | Booking race test (§8.3); double-submit send; invite double-accept | P3/P5 |
| Interaction QA | §11 checklist per surface, both themes, reduced motion, keyboard-only walkthrough of inbox + wizard | Exit criteria of each phase + P6 audit |
| Load sanity | Seeded 500-message mailbox; scripted 1,000 inbound/day simulation against free-tier meters | P4, P6 |

No test may depend on Mailflare or any external instance; fixtures are original.

---

## 19. Launch & Distribution

- **Repo**: public GitHub, MIT, README with screenshots (taken from a seeded demo instance), feature list limited to what shipped, the free-tier capacity table (§15) stated honestly.
- **Deploy to Cloudflare button** at the top of the README + a `/deploy` guide in the app itself (the PushKit pattern: the live demo site carries its own install docs).
- **AI-agent install prompt** in the README (the tactic Mailflare proved): a copy-paste block instructing an agent (Claude Code / Codex / Cursor) to read the README + deploy docs, ask the operator for account ID + tokens via secret input, create D1/R2/Queues with the fixed names, deploy both Workers, set `APP_SECRET` + `SETUP_TOKEN`, and hand back the app URL + the setup step. Written for this product's exact resource names; tested end-to-end in P6.
- **Demo instance**: a read-only seeded demo (sample mailboxes, bookings) so evaluators see the inbox without deploying.
- **Sequencing**: awesome-selfhosted PR → Show HN → Product Hunt → relevant communities (r/selfhosted, Cloudflare forums, Indie Hackers). One channel at a time, days apart, with the owner responding to issues personally in the first weeks.
- **SEO**: landing page targets "free business email", "Google Workspace alternative", "custom domain email free", "self-hosted email Cloudflare" — with the honest framing (you bring a domain + a free Cloudflare account; sending via your own provider key).
- **Launch gate**: nothing launches before P6 exit criteria pass. A mail product that loses or garbles mail destroys trust permanently; the bar is the full §18 matrix, not a date.

---

## 20. Document Map (what the build produces alongside code)

| Doc | Contents | Phase |
|---|---|---|
| `README.md` | Pitch, screenshots, Deploy button, AI-agent prompt, capacity table | P6 (drafted P0) |
| `docs/deploy.md` (+ in-app `/deploy`) | Step-by-step operator install, token scopes, recovery | P1–P6 |
| `docs/extending.md` | Provider interface, webhooks, API tokens, theming | P4–P6 |
| `docs/deliverability.md` | SPF/DKIM/DMARC in plain language, reputation expectations | P3 |
| `THIRD_PARTY.md` | Template + block licences/attribution | P0 |
| This plan | `PLAN.md` at repo root; kept current as decisions change | Always |

*End of plan.*
