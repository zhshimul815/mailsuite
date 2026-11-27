# Configuration

Two levels (PLAN.md §13):

1. **Infrastructure config** — Wrangler bindings, environment variables, and Worker secrets. Set at deploy time.
2. **Admin settings UI** — branding, defaults, quotas, toggles, and booking page settings. Changed in the app, stored in the D1 `settings` table, no redeploy.

Every admin setting has a documented default in code; no setting is reachable only through the UI.

## Wrangler bindings

The App Worker uses these bindings. Names in the Wrangler configuration must match the code.

| Binding | Type | Resource name | Required | Notes |
|---|---|---|---|---|
| D1 database binding | D1 | `mailsuite-db` | Yes | All workspace data. See the schema sketch in PLAN.md §14.1. |
| R2 bucket binding | R2 | `mailsuite-files` | Yes | Raw `.eml`, attachments, large HTML bodies, branding assets, exports. Layout in PLAN.md §14.2. |
| Inbound Queue binding | Queue (producer in the Email Worker, consumer in the App Worker) | `mailsuite-inbound` | Yes | Email Worker enqueues `{ r2Key, envelopeFrom, envelopeTo, receivedAt }`. |
| Outbound Queue binding | Queue | `mailsuite-outbound` | Yes | Send jobs, including the 5-second undo-send delay; 3 retries with backoff, then a dead-letter flag on the message. |
| Reminders Queue binding | Queue | `mailsuite-reminders` | Yes | Booking reminders and webhook deliveries/retries. |
| `send_email` binding | Email Sending | — | Only for the Cloudflare Email Sending provider | Requires Workers Paid. See [providers.md](providers.md). |
| Cron Triggers | Cron | — | Yes | Every 15 min: due booking reminders. Hourly: webhook retries, presence cleanup. Daily 03:00 UTC: stats rollup, storage recalculation, trash/spam purge, expired draft/OTP/invite/session cleanup. |

The Email Worker uses the R2 binding and the inbound Queue producer binding only. It exports an `email()` handler and nothing else.

Exact binding identifiers are those in the Wrangler configs shipped in the repo; if a config and this table disagree, the config and code win and this doc should be fixed in the same change.

## Environment variables and secrets

| Name | Kind | Required | Purpose |
|---|---|---|---|
| `APP_NAME` | Config value (not a secret) | Yes, has a default | The product's working name (`MailSuite`). The single place the name is set in code, plus admin branding. Rename here and in branding settings. |
| `APP_SECRET` | Worker secret | Yes | Key material for AES-GCM encryption of secrets stored in D1. Set with `npx wrangler secret put APP_SECRET`. Never commit it. Rotating it invalidates stored encrypted keys — see [deployment.md](deployment.md) token rotation. |
| `SETUP_TOKEN` | Worker secret | Yes, for first run | One-time bootstrap token for `/setup`. After the owner account exists, the token path is permanently disabled. Re-used only in the documented recovery flow. |
| `RECOVERY_MODE` | Worker secret / env flag | No | Only set during the documented owner-recovery flow in [deployment.md](deployment.md). Remove it as soon as recovery is complete. |

Set secrets with Wrangler, not in config files:

```bash
npx wrangler secret put APP_SECRET
npx wrangler secret put SETUP_TOKEN
```

Secrets stored in D1 (entered in the UI, AES-GCM-encrypted, write-only — never returned by any API):

| Stored value | Where entered | Notes |
|---|---|---|
| Cloudflare API token | Setup wizard / Admin → Cloudflare connection | UI shows only last 4 characters and status after save. Scopes: [email-routing.md](email-routing.md). |
| Resend API key | Wizard step 5 / Admin → Providers & keys | Validated by a live Resend API call. |
| SES access key ID + secret + region | Wizard step 5 / Admin → Providers & keys | Validated via SES `GetAccount` / `GetSendQuota`. |
| Webhook signing secrets | Admin → Webhooks | Stored encrypted; used to HMAC-sign outbound webhook deliveries. |

## Admin settings (Level 1)

Stored workspace-scoped in the `settings` key/value table and read through one cached config module (PLAN.md §13.1).

### Branding

| Setting | Effect |
|---|---|
| App name | App shell, emails, booking page, PWA manifest |
| Logo upload | Stored in R2; shown in the app, emails, booking page, and PWA manifest/icons |
| Favicon | Browser/PWA icon fallback |
| Accent colour | Picker over the shadcn token palette plus custom hex; writes the same CSS variables a developer can set in code |
| Default theme | Light / dark / system for new users |

### Email defaults

| Setting | Effect |
|---|---|
| Default sending provider per domain | See [providers.md](providers.md) |
| Default signature / footer (HTML) | Applied to new mailboxes; per-mailbox signature overrides it |
| Enforced domain footer | Admin-set HTML footer/disclaimer appended to all outbound mail on the domain at send time, below the sender's signature. Staff cannot edit or remove it. Per-domain on/off. |
| Remote-image blocking default | Block or allow by default; users can override per message or per sender |

### Quotas and retention

| Setting | Default / notes |
|---|---|
| Per-mailbox storage quota | Admin-set default (plan example: 1 GB) plus per-mailbox overrides. Usage is R2 bytes attributed per mailbox. Warnings at 80%; at 100% compose is blocked for new attachments and inbound is still accepted. |
| Trash auto-purge days | Default 30 |
| Spam retention days | Admin-configurable |
| Draft cleanup days | Admin-configurable; expired drafts are cleaned by the daily Cron |

### Feature toggles

| Toggle | Effect when off |
|---|---|
| Booking | Hides all booking UI and disables public booking pages |
| Catch-all (per domain) | Unmatched local parts are accepted-then-discarded with a stats counter instead of delivered to the catch-all mailbox |
| Shared mailboxes | Hides shared-mailbox affordances |
| Staff mailbox creation | Staff cannot self-serve mailbox creation (admins still can). Per-user flag: `can_create_mailboxes`, default on. |
| Web push notifications | Disables Web Push for the workspace |
| Custom CSS | Disables the custom CSS feature entirely |

### Booking page

Logo, accent colour, welcome text, and staff page header text. The public page rebrands from these fields. See [booking.md](booking.md).

### Locale

Default timezone and default language. V1 ships an English UI; the language setting is stored, and additional locales are a post-launch item (stated in the UI).

### Custom CSS

A single admin-only textarea. Rules:

- CSS is scoped under a wrapper class and applied to the owner app and the public booking page.
- Sanitised: no `</style>` breakout, no external `@import` URLs except whitelisted fonts.
- The UI carries this warning verbatim in substance: "Custom CSS can break your layout. This is for you or your developer."

## Per-domain configuration

Set in Admin → Domains and stored on the `domains` and `sending_providers` rows:

- Status: `setup_pending`, `active`, `suspended`.
- Routing enabled on/off; catch-all mailbox designation.
- Sending provider per domain, with its encrypted provider config.
- DMARC policy as the domain moves from `p=none` toward `quarantine` / `reject` (see [deliverability.md](deliverability.md)).
- DNS records created by the automation are tracked in `dns_records_managed`, so removing a domain deletes exactly the records and routing rules the product created, after a typed confirmation.

## Defaults a developer can change in code

- Motion tokens, theme tokens, and the Tailwind v4 / shadcn CSS variables: see [extending.md](extending.md).
- Search body-index cap (100 KB per message), attachment and message size guard (25 MB), OTP expiry (10 minutes) and attempt limit (5), invite expiry (7 days), reminder offsets (24 h and 1 h), trash retention (30 days): these are product defaults from PLAN.md. Changing them in code changes behaviour for the whole instance; prefer the admin setting where one exists.
