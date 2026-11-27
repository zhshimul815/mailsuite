# Deployment

Operator install guide for MailSuite. One instance serves one team/workspace and runs entirely in your own Cloudflare account.

Related: [configuration.md](configuration.md), [email-routing.md](email-routing.md), [providers.md](providers.md), [security.md](security.md), [troubleshooting.md](troubleshooting.md).

## Prerequisites

| Requirement | Notes |
|---|---|
| Cloudflare account | Free tier works unless you choose the Cloudflare Email Sending provider, which requires Workers Paid ($5/mo). |
| Domain on Cloudflare | The domain's zone must be in the same Cloudflare account. The wizard can only automate DNS and Email Routing for zones it can list. |
| Node.js and npm | For install, migrations, and deploy scripts. |
| Wrangler | Installed as a project dev dependency (`wrangler` in `package.json`). Run it as `npx wrangler …`. |
| Git | To clone the repository. |
| A sending provider (for outbound) | Resend account, Amazon SES account, or Cloudflare Email Sending on Workers Paid. Receiving works before a provider is configured; sending, invites, and OTP mail need a provider. See [providers.md](providers.md). |

You do not need a separate database, Redis, or SMTP server. State lives in D1, R2, and Queues.

## Resource names (fixed)

Do not rename these after setup. Email Routing rules target the Email Worker by name, and the docs, wizard, and AI-agent prompt use these exact names.

| Resource | Name |
|---|---|
| D1 database | `mailsuite-db` |
| R2 bucket | `mailsuite-files` |
| Queue — inbound | `mailsuite-inbound` |
| Queue — outbound | `mailsuite-outbound` |
| Queue — reminders | `mailsuite-reminders` |
| App Worker | Per your Wrangler configuration (`name` in the app Worker's config) |
| Email Worker | Fixed at deploy time (plan convention: `<app>-email`). Fix the name before first setup and never rename it afterwards (PLAN.md R7). |

## Install steps

### 1. Clone and install

```bash
git clone https://github.com/zhshimul815/mailsuite.git
cd mailsuite
npm install
```

If you cloned a fork, replace `zhshimul815` with the user or organisation hosting your fork.

### 2. Log in to Wrangler

```bash
npx wrangler login
npx wrangler whoami
```

Confirm the account ID shown is the account that holds your domain's zone.

### 3. Create resources

```bash
npx wrangler d1 create mailsuite-db
npx wrangler r2 bucket create mailsuite-files
npx wrangler queues create mailsuite-inbound
npx wrangler queues create mailsuite-outbound
npx wrangler queues create mailsuite-reminders
npx wrangler queues create mailsuite-dlq
```

Copy the returned D1 database ID and Queue IDs into the Wrangler configuration for both Workers (app and Email Worker). Binding names and the full table are in [configuration.md](configuration.md).

If a resource already exists, do not create a second one with a different name. Reuse the existing resource and check that the Wrangler configuration points at it.

### 4. Set secrets

Two Worker secrets are required. Use long random values (for example 32+ random bytes, hex or base64). Never commit them, never put them in `wrangler` config files, and never paste them into an issue or chat log.

```bash
npx wrangler secret put APP_SECRET
npx wrangler secret put SETUP_TOKEN
```

| Secret | Purpose |
|---|---|
| `APP_SECRET` | Key material for AES-GCM encryption of secrets stored in D1 (Cloudflare API token, Resend key, SES secret, webhook secrets). Changing it after keys are stored makes those stored values undecryptable — see Token rotation below. |
| `SETUP_TOKEN` | One-time bootstrap token for `/setup`. The deploy flow prompts for it, or you set it here. After the owner account is created, the setup-token path is permanently disabled. |

Set the same secrets on the Email Worker only if its configuration requires them; the Email Worker itself only writes raw mail to R2 and enqueues a job. When in doubt, follow the Wrangler configs shipped in the repo rather than adding secrets speculatively.

### 5. Run migrations

```bash
# Local D1 (development)
npm run db:migrate:local
# Remote D1 (production) — equivalent to:
# npx wrangler d1 migrations apply mailsuite-db --remote
npm run db:migrate:remote
```

Migrations are numbered SQL files under `migrations/`. Re-applying migrations is idempotent by design (PLAN.md P0 exit criteria). If a migration fails, stop, read the exact error, and fix that migration — do not hand-edit the remote database to skip it.

For local development, `npm run dev` runs the Next.js dev server. Use the smoke test to verify a fresh local database:

```bash
npm run smoke:d1
npm test
```

### 6. Deploy both Workers

```bash
# App Worker (OpenNext build + deploy)
npm run deploy

# Email Worker — use the Email Worker's own Wrangler config in workers/
# (exact config filename ships with the worker; the pattern is:)
npx wrangler deploy --config <email-worker-wrangler-config>
```

Order matters for a first deploy: deploy the Email Worker and the App Worker before you enable Email Routing in the wizard, so routing rules have a live target. After deployment, note both Worker names and the app URL (`https://<app-worker>.<your-subdomain>.workers.dev` or your custom domain).

Health check after deploy:

1. Open the app URL — you should be redirected to `/setup` on a fresh instance.
2. In the Cloudflare dashboard or via `npx wrangler tail`, confirm both Workers are listed.
3. In the admin panel (after setup), the Cloudflare connection page verifies that the app and Email Worker exist.

### 7. First run: the setup wizard

1. Open `<app URL>/setup`.
2. Enter the `SETUP_TOKEN` value once. This creates the owner account and permanently closes the token path (the endpoint then returns 404).
3. Connect Cloudflare: paste the scoped API token (scopes in [email-routing.md](email-routing.md)). The app runs a permission self-test and stores the token encrypted.
4. Add a domain: pick the zone. If the domain already has MX records (for example Google or Microsoft), the wizard warns that existing mail will break and requires explicit confirmation before overwriting.
5. Enable routing + DNS: click "Set up automatically". The app enables Email Routing and writes the MX and SPF records.
6. Verify DNS: wait for the per-record checklist to go green. Propagation can take time; the wizard is resumable and the domain sits in `setup_pending` until checks pass.
7. Choose a sending provider, enter its keys, let the wizard write the provider DNS (DKIM, DMARC), and pass verification. See [providers.md](providers.md).
8. Test send: send a real test email to an external address and confirm it arrives.
9. Create the first mailbox. The wizard creates its routing rule through the Cloudflare API.

After a provider is configured, set the owner's login email. All later sign-ins use OTP or a magic link by email.

## Custom domain for the app

The app itself can run on a `workers.dev` URL or on a custom domain/subdomain managed in your Cloudflare account (for example `mail.example.com` for the app, on the same or a different zone than your mail domain).

1. In the Cloudflare dashboard, open the App Worker → Settings → Domains & Routes (or configure `routes` in the Wrangler config and redeploy).
2. Add the custom domain and let Cloudflare create the DNS record and certificate.
3. Redeploy if you changed the Wrangler config.
4. Open the custom domain and confirm `/setup` or the login page loads over HTTPS.
5. If you use the Cloudflare Email Sending provider, keep the app domain distinct from any domain restrictions the `send_email` binding applies — the wizard checks the current constraint at setup time.

Do not point a mail domain's MX records at anything other than the Cloudflare Email Routing values the wizard writes.

## Recovery and lockout

### Owner locked out (no working login email / provider down)

Documented recovery (PLAN.md §10.3):

1. Set a new `SETUP_TOKEN` secret:

   ```bash
   npx wrangler secret put SETUP_TOKEN
   ```

2. Set the recovery flag secret/env the build exposes for this purpose (`RECOVERY_MODE`) following the value documented in [configuration.md](configuration.md).
3. Redeploy if your setup requires it for secret changes to take effect on the target Worker.
4. Open `/setup`. In recovery mode it re-opens for owner recovery only — it does not create a second workspace.
5. Restore owner access, set a working login email, then remove the recovery flag and redeploy.

If no recovery flag is present in your build, stop and follow the runbook in [security.md](security.md) rather than editing D1 by hand.

### Lost `SETUP_TOKEN` before first setup

The token path has not been used yet, so set a new value with `npx wrangler secret put SETUP_TOKEN` and use the new value at `/setup`.

### Lost Cloudflare API token (the one pasted into the wizard)

Create a new scoped token in Cloudflare (scopes in [email-routing.md](email-routing.md)), then in the admin panel open Cloudflare connection → reconnect/replace token, paste the new token, and confirm the self-test passes. Revoke the old token in Cloudflare afterwards.

### Provider key lost or leaked

Rotate the key at the provider first, then replace it in Admin → Providers & keys. Stored keys are write-only: the UI never shows a saved key, so a lost key cannot be recovered from MailSuite — it must be re-issued by the provider.

## Token rotation

| Item | How to rotate | Effect |
|---|---|---|
| Cloudflare API token (wizard) | Admin → Cloudflare connection → replace token; self-test must pass; revoke the old token in Cloudflare | No data loss. Routing and DNS automation pause while no valid token is stored. |
| Resend API key | Re-issue in Resend, replace in Admin → Providers & keys, send a test email | Sends fail until the new key verifies. |
| SES access key | Create a new IAM access key, replace both key ID and secret in Admin → Providers & keys, verify with `GetAccount`, then deactivate the old key in AWS | Sends fail until the new credentials verify. |
| `SETUP_TOKEN` | `npx wrangler secret put SETUP_TOKEN` | Only meaningful before setup completes, or during the documented recovery flow. |
| `APP_SECRET` | Do not rotate casually. Rotating it makes every AES-GCM-encrypted value in D1 (Cloudflare token, provider keys, webhook secrets) undecryptable. If rotation is required: rotate `APP_SECRET`, then re-enter the Cloudflare token and every provider key in the admin UI, and re-create webhook secrets. Plan a maintenance window; sending and DNS automation are down until keys are re-entered. | High impact — see above. |
| Personal API tokens | Settings → Developer: revoke and issue a new token | Only the token owner's scripts are affected. See [api.md](api.md). |
| Webhook secrets | Admin → Webhooks: regenerate the secret and update the receiver | Receivers must update their HMAC verification at the same time. See [api.md](api.md). |

## Backup and restore

### What to back up

| Data | Where it lives | Backup method |
|---|---|---|
| Workspace data (users, mailboxes, messages metadata, settings, bookings) | D1 (`mailsuite-db`) | Admin → System → backup/export (workspace JSON), plus a D1 export (below) |
| Raw mail, attachments, large bodies, branding, exports | R2 (`mailsuite-files`) | Admin export includes raw mail export; for a full copy, sync the bucket with `rclone` or Wrangler R2 object commands to operator storage |
| Configuration | Wrangler configs in git | Keep the repository (without secrets) in version control |
| Secrets | Worker secrets + provider dashboards | Keep a record in your password manager of which secrets exist and where each provider key was issued — not a copy of values in the repo |

### Export from the product

Admin → System → backup/export produces a full workspace JSON export plus a raw mail export. Exports are generated into R2 under `export/<workspaceId>/<exportId>.zip` and expire; download and store them outside Cloudflare.

### D1 export

```bash
npx wrangler d1 export mailsuite-db --remote --output ./mailsuite-db-backup.sql
```

Store the SQL file with the R2 copy and the repository revision that produced it. A D1 export without the matching R2 objects restores message metadata without raw mail and attachments.

### Restore

1. Deploy the same (or a later, migration-compatible) revision of the code.
2. Create fresh resources with the fixed names above, or reuse the surviving ones.
3. Run migrations: `npm run db:migrate:remote`.
4. Import the D1 SQL:

   ```bash
   npx wrangler d1 execute mailsuite-db --remote --file ./mailsuite-db-backup.sql
   ```

5. Restore R2 objects to `mailsuite-files` preserving keys exactly (`raw/…`, `att/…`, `body/…`, `brand/…`).
6. Re-set Worker secrets (`APP_SECRET` must be the same value used when the backed-up encrypted keys were stored, or you must re-enter every provider key and the Cloudflare token after restore).
7. Deploy both Workers, then verify: owner login, one mailbox opens, a test send succeeds, Email Routing rules still target the Email Worker by its original name.

If the Email Worker was renamed during a restore, routing breaks. Restore it under its original name (PLAN.md R7).

## Updating

```bash
git pull
npm install
npm run db:migrate:remote
npm run deploy
# redeploy the Email Worker as well if it changed
```

Read the release notes / `PLAN.md` changes for the version before updating production. Back up D1 and R2 first (above).
