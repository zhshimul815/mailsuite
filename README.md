# MailSuite

<!-- Text logo: replace public/logo-text.svg with your own if you rebrand via APP_NAME. -->
![MailSuite](public/logo-text.svg)

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)
[![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js&logoColor=white)](https://nextjs.org/)

MailSuite is a free, MIT-licensed, open-source, self-hosted business email and booking product for small teams. It runs entirely on your own Cloudflare account: custom-domain mailboxes with a three-pane inbox, shared mailboxes, team roles, delivery reporting and suppression, and public booking pages with availability, slots, .ics files, and cancel/reschedule links. Inbound mail uses Cloudflare Email Routing. Outbound mail uses your choice of Resend, Amazon SES, or Cloudflare Email Sending. One instance serves one team/workspace. There is no telemetry, no pro tier, and no hosted version in this repository.

> Working name: `MailSuite` is a working name. It is stored as a single config value, `APP_NAME`, plus the admin branding settings, so a rename is a config change.

## Deploy

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/zhshimul815/mailsuite)

> The button deploys this repository. If you forked it, replace `zhshimul815` in the button URL with your own GitHub user or organisation first. The button provisions the Worker, D1, R2, and Queues in your Cloudflare account. You still need to set the `APP_SECRET` and `SETUP_TOKEN` secrets and run the setup wizard — see [docs/deployment.md](docs/deployment.md).

Manual and AI-agent installs are documented below and in [docs/deployment.md](docs/deployment.md).

## Screenshots

Screenshots are taken from a seeded demo instance.

| View | File |
|---|---|
| Inbox (three-pane) | ![Inbox](public/screenshots/inbox.png) |
| Compose | ![Compose](public/screenshots/compose.png) |
| Admin overview / stats | ![Admin overview](public/screenshots/admin-overview.png) |
| Setup wizard | ![Setup wizard](public/screenshots/setup-wizard.png) |
| Public booking page | ![Booking page](public/screenshots/booking-page.png) |
| Booking management | ![Booking management](public/screenshots/booking-manage.png) |

Files: `public/screenshots/inbox.png`, `public/screenshots/compose.png`, `public/screenshots/admin-overview.png`, `public/screenshots/setup-wizard.png`, `public/screenshots/booking-page.png`, `public/screenshots/booking-manage.png`.

## Features

### Email

- Custom-domain mailboxes: primary addresses, aliases, plus addressing (`name+tag@domain`), and an optional per-domain catch-all mailbox.
- Inbound pipeline: Cloudflare Email Routing → Email Worker → R2 (raw `.eml`) → Queue → `postal-mime` parsing, threading, attachment storage, folder placement.
- Three-pane inbox modelled on the shadcn/ui Mail example: folders/nav, message list, reading pane; threaded conversations by default.
- Folders: Inbox, Sent, Drafts, Starred (flag), Spam, Trash, Archive. Labels (many-to-many, per mailbox), bulk actions, filters/rules, block/allow lists.
- Search: indexed subject/sender search, then FTS5 full-text over subject, sender, and body text (body capped at 100 KB per message for indexing) with `from:`, `to:`, `in:`, `has:attachment`, `before:`, `after:`, `label:` filters. No attachment-content search, no fuzzy matching.
- Compose: TipTap rich text (lazy-loaded) with plain-text toggle, To/Cc/Bcc chips, autocomplete, From selector for accessible mailboxes/aliases, attachments up to 25 MB total, server-side drafts with autosave, per-mailbox signatures, reply/reply-all/forward with correct `In-Reply-To` and `References` headers.
- Sending providers: Resend, Amazon SES, Cloudflare Email Sending (`send_email` binding, Workers Paid). Per-domain provider selection. See [docs/providers.md](docs/providers.md).
- Delivery reporting: provider events for delivered, bounced, complained, delayed, and failed; per-message delivery timeline in Sent; bounce notification to the sender's mailbox; admin delivery report per domain/provider/day.
- Suppression: hard bounces and complaints add the recipient to a per-domain suppression list. Compose warns and blocks by default (admin-overridable).
- Rendering safety: HTML sanitised against an allowlist, remote images blocked by default, sandboxed mail rendering, attachment type warnings.
- Storage quotas: per-mailbox quota (admin-set), warnings at 80% and 100%, inbound mail is never bounced for quota.

### Booking

- Public pages at `/book/[username]` and `/book/[username]/[eventSlug]`. No login for visitors. Rate-limited.
- Event types: duration, buffer before/after, minimum notice, max bookings per day, location type (`link`, `phone`, `in_person`, `custom`), description, colour, public on/off, custom questions (`text`, `textarea`, `select`).
- Availability: schedules in the host's IANA timezone (weekday, start/end as minutes after midnight), date overrides for days off or custom hours.
- Slot generation in UTC; display in the visitor's timezone on the public page and the host's timezone in the owner calendar. Overlap is re-checked in a D1 transaction at write time; a conflict returns `409 SLOT_TAKEN`.
- Emails: confirmation to the visitor, notification into the staff member's MailSuite inbox, reminders (default 24 h and 1 h before), cancellation/reschedule notices. Confirmation includes a `.ics` attachment and a Google Calendar link.
- Manage links: `/book/manage/[signedToken]` with an HMAC-signed token. Two-step cancel; reschedule re-enters the slot picker, marks the old booking `rescheduled`, and creates a new one.
- Owner side: bookings in the calendar and in a bookings list (upcoming/past/cancelled), cancel and mark no-show actions, booking link page with public URL, QR code, copy button, enable/disable, and preview.

### Admin

- Setup wizard: paste one scoped Cloudflare API token, then add a domain, enable Email Routing, write MX/SPF/DKIM/DMARC records, verify DNS, choose a sending provider, send a test email, and create the first mailbox — without opening the Cloudflare dashboard after the token step. See [docs/email-routing.md](docs/email-routing.md).
- Domains, providers and encrypted keys, team and staff (invite, deactivate, roles: owner / admin / staff), mailbox access matrix (`full` / `read_only`), aliases, catch-all designation.
- Thread assignment and presence: a thread can be assigned to a member; a heartbeat flag shows when another member is viewing or replying (best-effort, not a lock).
- Branding and settings: app name, logo, favicon, accent colour, default theme, email defaults, enforced domain footer, quotas and retention, feature toggles, booking page branding, locale defaults, and scoped custom CSS. See [docs/configuration.md](docs/configuration.md).
- Stats: inbound/outbound charts (7/30/90 days), per-domain split, per-provider success/failure, mailbox storage vs quota, booking counts, and free-tier usage meters.
- Audit log, queue depths and failed jobs, storage breakdown, backup/export (workspace JSON plus raw mail export), and a danger zone (purge trash, wipe instance).

### PWA

- Installable mailbox app: manifest name, colours, and icons come from branding settings. Shortcuts for Compose, Bookings, and Search.
- Service worker: app shell precached; mail lists and thread reads are network-first with cache fallback. Admin panel, secret-bearing API responses, and public booking pages are never cached. Cache is cleared on logout.
- Offline: previously loaded threads are readable offline; offline compose queues to an on-device outbox and sends on reconnect (best-effort, per-device); offline archive/star actions replay on reconnect. See [docs/pwa.md](docs/pwa.md).
- App badge with unread count (Badging API) and Web Push (VAPID) for new mail and booking notifications, with per-user settings. Payload contains sender and subject snippet only.

## Architecture

| Layer | Choice |
|---|---|
| Framework | Next.js 16 (App Router) + TypeScript |
| Styling | Tailwind CSS v4 + shadcn/ui (Base UI flavour) |
| Runtime | Cloudflare Workers via OpenNext (`@opennextjs/cloudflare`) |
| Database | Cloudflare D1 |
| Storage | Cloudflare R2 — raw `.eml`, attachments, large HTML bodies, branding assets, exports |
| Queues | Cloudflare Queues — inbound processing, outbound sending, reminders/webhook delivery |
| Scheduled work | Cron Triggers — reminder dispatch every 15 min, hourly retries/cleanup, daily rollups and purges at 03:00 UTC |
| Inbound email | Cloudflare Email Routing → separate lightweight Email Worker (`email()` handler) |
| Outbound email | Resend, Amazon SES, or Cloudflare Email Sending (`send_email` binding) |
| Auth | Passwordless: 6-digit OTP and magic link by email; setup-token bootstrap for first run |
| Mail parsing | `postal-mime` in the Queue consumer |
| Rich text | TipTap, lazy-loaded |

Two Workers are deployed from this repo:

1. **App Worker** — the Next.js application, API, Queue consumers, and Cron handlers.
2. **Email Worker** — exports only an `email()` handler. It streams the raw message to R2, enqueues a job on the inbound Queue, and returns. Routing rules target this Worker by name; do not rename it after setup.

Inbound flow:

```
Sender → Cloudflare Email Routing (MX) → routing rule → Email Worker email()
  → raw message to R2 (raw/<domain>/<yyyy-mm>/<messageId>.eml)
  → enqueue { r2Key, envelopeFrom, envelopeTo, receivedAt } on the inbound Queue
Queue consumer (App Worker):
  → fetch raw from R2 → postal-mime parse → resolve mailbox (exact, alias, plus, catch-all)
  → threading → insert message (D1) → attachments to R2 → rules/spam scoring → folder
  → unread counters + stats → webhooks (mail.received)
```

Outbound flow: compose → `POST /api/messages/send` → message row plus a job on the outbound Queue (with a 5-second undo window) → provider adapter → `send_log` entry → provider delivery events update `delivery_status`.

Data model, R2 layout, Queue, and Cron details: [PLAN.md](PLAN.md) §14 and [docs/configuration.md](docs/configuration.md).

## Cost and free-tier capacity

MailSuite runs on the operator's own Cloudflare account. The product itself has no licence fee and no per-seat fee. Costs, if any, are the operator's Cloudflare plan, domain, and sending-provider usage.

Free-tier limits and capacity from PLAN.md §15 (re-verify against Cloudflare's published limits; they change):

| Resource | Free limit |
|---|---|
| Workers requests | 100,000 / day |
| Workers CPU | 10 ms / invocation (free) |
| D1 reads / writes | 5M rows read / 100k rows written per day; 5 GB total storage |
| R2 storage | 10 GB free; egress free |
| Queues | 10,000 operations / day (free) |
| Email Routing | Free; per-message size ~25 MB |

| Item | Value from the plan |
|---|---|
| Realistic free-tier capacity | ~3,000–5,000 inbound emails/day and similar outbound before Queues operations and D1 writes bind |
| Team size at that volume | ~10–40 active mailboxes at 50–150 mails/mailbox/day, plus dashboard and booking traffic inside 100,000 requests/day |
| R2 storage estimate | At ~75 KB average raw + attachments per mail, 10 GB ≈ 130,000+ stored emails |
| First wall | Queues operations (10,000/day free) |
| Second wall | D1 writes (100,000/day) |
| Third wall | Workers requests (100,000/day) |

Workers Paid ($5/mo) is required only if you select Cloudflare Email Sending. Per the plan it includes 10M requests/month, higher D1 allowances (25B reads / 50M writes per month included at the time of writing — re-verify), and Queues at 1M operations/month included. Sending-provider limits are separate: for example Resend free is 3,000/month and 100/day, and a new Amazon SES account starts in the sandbox at 200/day to verified recipients only. See [docs/providers.md](docs/providers.md).

The admin overview shows free-tier meters (Workers requests, D1 storage, R2 storage) so an operator can see which wall is approaching.

## Quick start

Prerequisites: Node.js, Wrangler, a Cloudflare account, and a domain on Cloudflare. Full steps: [docs/deployment.md](docs/deployment.md).

```bash
git clone https://github.com/zhshimul815/mailsuite.git
cd mailsuite
npm install

# Create resources (names are fixed — the wizard, routing rules, and docs use them)
npx wrangler d1 create mailsuite-db
npx wrangler r2 bucket create mailsuite-files
npx wrangler queues create mailsuite-inbound
npx wrangler queues create mailsuite-outbound
npx wrangler queues create mailsuite-reminders
npx wrangler queues create mailsuite-dlq

# Secrets (use long random values; never commit them)
npx wrangler secret put APP_SECRET
npx wrangler secret put SETUP_TOKEN

# Migrations
npm run db:migrate:local    # local D1
npm run db:migrate:remote   # remote D1: wrangler d1 migrations apply mailsuite-db --remote

# Local development
npm run dev

# Deploy (builds with OpenNext and deploys the App Worker; deploy the Email Worker too — see docs/deployment.md)
npm run deploy
```

After deploy, open `/setup` on your Worker URL, enter the `SETUP_TOKEN` value once to create the owner account, then follow the wizard: connect Cloudflare, add a domain, verify DNS, choose a sending provider, send a test email, create the first mailbox.

Local scripts in `package.json`: `dev`, `build`, `lint`, `typecheck`, `test`, `test:core`, `test:email`, `test:booking`, `smoke:d1`, `preview:cf`.

## AI-agent install prompt

Copy the block below into an AI coding agent (for example Claude Code, Codex, or Cursor) running in a clone of this repository. Fill in nothing in advance; the agent must ask you for secrets through secret input.

```text
Install MailSuite for me.

1. Read README.md and docs/deployment.md in this repository first, and follow them exactly. Do not invent resource names, binding names, or secret names.
2. Ask me for my Cloudflare account ID. Ask me for any Cloudflare API token and for the values of APP_SECRET and SETUP_TOKEN only through secret input — never ask me to paste a secret into chat, and never print, log, commit, or echo a secret value back to me. If APP_SECRET or SETUP_TOKEN do not exist yet, generate long random values, set them as Worker secrets, and tell me where they are stored without showing the values in plain text in your summary.
3. Create these Cloudflare resources with these exact names if they do not already exist:
   - D1 database: mailsuite-db
   - R2 bucket: mailsuite-files
   - Queue: mailsuite-inbound
   - Queue: mailsuite-outbound
   - Queue: mailsuite-reminders
   Put the returned IDs into the Wrangler configuration for the app Worker and the Email Worker.
4. Set the Worker secrets APP_SECRET and SETUP_TOKEN.
5. Run the D1 migrations against the remote database (wrangler d1 migrations apply mailsuite-db --remote) and report how many migrations applied.
6. Deploy both Workers: the main app Worker and the Email Worker. Do not rename the Email Worker after deployment — Email Routing rules target it by name.
7. When the deploy succeeds, return: (a) the app URL, (b) confirmation that APP_SECRET and SETUP_TOKEN are set (not their values), and (c) the next setup step in this exact form: "Open <app URL>/setup and enter your SETUP_TOKEN once to create the owner account, then follow the wizard to connect Cloudflare, add your domain, choose a sending provider, and create your first mailbox."
8. If any step fails, stop, show me the exact error, and tell me which step failed. Do not retry a failed deploy or migration in a loop.
```

## Configuration summary

Full reference: [docs/configuration.md](docs/configuration.md).

| Item | Where |
|---|---|
| `APP_NAME` | Single config value for the working name; admin branding can override the displayed name |
| `APP_SECRET` | Worker secret. Key material for AES-GCM encryption of stored provider keys and the Cloudflare API token |
| `SETUP_TOKEN` | Worker secret. One-time bootstrap token for `/setup`; the token path closes permanently once the owner account exists |
| D1 binding | Database `mailsuite-db` |
| R2 binding | Bucket `mailsuite-files` |
| Queue bindings | `mailsuite-inbound`, `mailsuite-outbound`, `mailsuite-reminders` |
| `send_email` binding | Optional; only for the Cloudflare Email Sending provider; requires Workers Paid |
| Provider keys (Resend, SES) and the Cloudflare API token | Entered in the admin UI / setup wizard; stored AES-GCM-encrypted in D1; write-only in the UI |

Day-to-day settings (branding, quotas, retention, feature toggles, booking page, custom CSS) are changed in the admin settings UI without a redeploy.

## Documentation

| Doc | Contents |
|---|---|
| [docs/deployment.md](docs/deployment.md) | Operator install, resource names, Wrangler steps, secrets, migrations, both Workers, custom domain, recovery/lockout, token rotation, backup/restore |
| [docs/configuration.md](docs/configuration.md) | Wrangler bindings, environment and secrets table, admin settings |
| [docs/providers.md](docs/providers.md) | Resend, Amazon SES (sandbox, SNS events), Cloudflare Email Sending; DNS records; deliverability notes |
| [docs/email-routing.md](docs/email-routing.md) | Cloudflare API token scopes, routing rules, catch-all, DNS automation |
| [docs/booking.md](docs/booking.md) | Event types, availability, slots, timezones, manage links |
| [docs/api.md](docs/api.md) | JSON API: auth, mailboxes, messages, send, bookings, public endpoints, provider event webhooks, personal API tokens, outbound webhooks (HMAC) |
| [docs/extending.md](docs/extending.md) | `SendingProvider` interface, webhooks, theming tokens, API tokens |
| [docs/deliverability.md](docs/deliverability.md) | SPF, DKIM, and DMARC in plain language; reputation |
| [docs/troubleshooting.md](docs/troubleshooting.md) | Setup, DNS, sending, receiving, booking, and PWA problems |
| [docs/pwa.md](docs/pwa.md) | Install, service worker, offline behaviour and limits, badge and push |
| [docs/security.md](docs/security.md) | Auth, secrets at rest, bootstrap and recovery, application security |
| [PLAN.md](PLAN.md) | Full build plan and design contract |

Third-party components and licences: [THIRD_PARTY.md](THIRD_PARTY.md).

## Out of scope

Per PLAN.md §16.2: no file drive, no full calendar app or two-way Google/Outlook calendar sync, no IMAP/POP/SMTP-submission access, no native mobile apps (the PWA is the mobile surface), no AI features, no multi-workspace or hosted SaaS mode (one instance = one team), no email import, and no newsletters or bulk sending.

## Contributing

Open an issue using the templates in `.github/ISSUE_TEMPLATE/`, or a pull request using `.github/pull_request_template.md`. Keep changes scoped, run `npm run lint`, `npm run typecheck`, and `npm test` before submitting, and do not include secrets, real API keys, or real mail content in issues, tests, or fixtures.

## License

MIT. See [LICENSE](LICENSE).

MailSuite is an original build. Mailflare was feature inspiration only; no code, copy, or assets from it are used. See [THIRD_PARTY.md](THIRD_PARTY.md).
