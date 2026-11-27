# Troubleshooting

Work through the section that matches the symptom. Where a fix is in the admin UI, the exact screen is named. Provider errors are shown verbatim in the product (compose, the wizard, and Admin → Providers & keys / send log) — quote that error when you ask for help.

## Setup and login

### `/setup` returns 404 on a fresh deploy

The setup-token path closes permanently once the owner account exists. If this is a fresh instance and no owner was created, check that the `SETUP_TOKEN` secret is set on the App Worker (`npx wrangler secret list`) and that you deployed after setting it. If an owner already exists, 404 is correct behaviour — sign in normally, or use the recovery flow in [deployment.md](deployment.md#recovery-and-lockout).

### The setup token is rejected

- Confirm you are entering the current `SETUP_TOKEN` value. If it was rotated, older copies no longer work.
- If the token was lost before setup completed, set a new one: `npx wrangler secret put SETUP_TOKEN`, then retry with the new value.
- If the owner account was already created, the token no longer works by design.

### OTP / magic-link email never arrives

Login mail is sent through the product's own sending stack, so it needs a configured, verified provider and domain.

- Before any provider exists, only the setup-token path works — that is expected.
- After setup: check Admin → Providers & keys for a failing provider status, and the send log for the OTP message's error.
- Check the receiving mailbox's spam folder and the suppression list — a suppressed login address will block auth mail like any other mail.
- Codes expire in 10 minutes and allow 5 attempts. Request a fresh code instead of retrying an old one.

### Cloudflare token self-test fails on one capability

The self-test names the capability and the exact permission to add. Add that scope to the token in Cloudflare (scopes table: [email-routing.md](email-routing.md)), or create a replacement token and use Admin → Cloudflare connection → replace token. A 401 means the token is invalid or revoked — issue a new one.

## DNS and domains

### DNS verification stays pending

- Propagation takes time. The wizard polls every 10 seconds while the step is open and has a "Re-check now" button. Leave the domain in `setup_pending` and resume the wizard later — state is saved.
- Confirm the domain's zone is in the same Cloudflare account as the token. The wizard can only manage zones the token can list.
- Check for a conflicting record: the wizard shows found-vs-expected for a wrong record. Fix the record it names, or let the wizard replace it.

### The wizard warns about existing MX records

The domain currently receives mail elsewhere (for example Google Workspace or Microsoft 365). Confirming replaces those MX records with Cloudflare's and the old service stops receiving mail for the domain. Do not confirm until you intend to migrate. Mailbox content is not imported.

### SPF check fails after setup

- There must be exactly one SPF TXT record. If another tool added a second one, merge its `include:` mechanisms into the MailSuite record and delete the extra record.
- Count DNS lookups in the record: SPF fails permanently above 10.
- Confirm the provider include matches the domain's current provider — switching providers re-runs DNS verification; a stale include from the old provider should be removed by that flow.

### DMARC reports go nowhere

The setup record sends reports to `dmarc@<domain>`. That address must route to a mailbox or the catch-all, or reports are discarded. Create the mailbox/alias or enable the catch-all for that address.

## Receiving mail

### No mail arrives at all

1. Admin → Domains: is the domain `active` and routing enabled?
2. Admin → Cloudflare connection: routing status per zone, and the health check that the Email Worker target exists.
3. Confirm the Email Worker still exists under its original name. Renaming it breaks routing rules (PLAN.md R7).
4. Send a test from an external account and check the domain's MX records resolve to `route1/2/3.mx.cloudflare.net`.
5. Check Admin → System for inbound Queue depth and failed jobs.

### Mail arrives for some addresses but not a new mailbox

A mailbox created in the admin UI gets its routing rule created through the API. Confirm the mailbox exists in Admin → Mailboxes and check the rule list in Admin → Cloudflare connection. Mail to an address with no mailbox, no alias, and no catch-all is accepted-then-discarded by design (no bounce is generated).

### Alias or plus-addressed mail lands in the wrong place

- Aliases deliver to their target mailbox. Check the alias's target in Admin → Mailboxes.
- `name+tag@domain` always delivers to `name@domain`; the tag is stored for filtering. A filter rule matching the tag may be moving the message — check Settings → Filters order (rules run in priority order).
- If the domain's catch-all is on, an address you expected to be unknown may be landing in the catch-all mailbox instead of being discarded.

### Attachments missing or a message looks garbled

- Messages over ~25 MB are rejected by Cloudflare Email Routing upstream and never reach MailSuite.
- Check the raw message: the original `.eml` is stored in R2 (`raw/<domain>/<yyyy-mm>/<messageId>.eml`). If the raw file is intact, the problem is rendering: remote images are blocked by default (use "Show images" in the reading pane), and incoming HTML is sanitised — scripts, forms, and event handlers are stripped by design. Use the plain-text view toggle to compare.
- Executable attachment types are flagged with a warning banner; the file is still downloadable.

### Too much spam, or real mail in Spam

Inbound filtering is Cloudflare's upstream checks plus a basic in-app scorer and your rules — not a trained classifier (PLAN.md §5.8). Use the allowlist for senders who must never land in Spam, "Block sender" in the reading pane for repeat offenders, and check that no filter rule is moving mail unexpectedly.

## Sending mail

### Test send fails in the wizard

The wizard shows the provider's own error. Match it to the provider:

| Symptom | Likely cause |
|---|---|
| Resend: domain not verified | Complete domain verification in Resend and confirm the DKIM/SPF records verify in Admin → Domains. |
| Resend: daily limit | Free tier is 100/day (3,000/month). The provider card shows the counter. Wait or upgrade at Resend. |
| SES: recipient not verified | The account is in the sandbox (200/day, verified recipients only). Verify the test recipient in SES, or request production access and use the wizard's re-check. See [providers.md](providers.md#ses-sandbox). |
| SES: credentials invalid | Re-issue the access key and replace both values in Admin → Providers & keys. Validation uses `GetAccount` / `GetSendQuota`. |
| Cloudflare Email Sending: plan error | This provider requires Workers Paid ($5/mo). Upgrade the Cloudflare account or choose another provider for the domain. |
| Cloudflare Email Sending: destination rejected | The beta binding has destination restrictions. The wizard shows the exact constraint it checked; send the test to an allowed destination or use another provider. |

### A message shows `send_failed`

Open the message: the provider's error is on it, and the same error is in the send log. Fix the cause (key, limit, suppressed recipient, provider outage), then compose again. The outbound Queue already retried 3 times with backoff before flagging the message.

### Sent, but the recipient says it never arrived

1. Open the message in Sent and read its delivery timeline: `sent` is not `delivered`.
2. If it bounced, the sender's mailbox also received a delivery-failure notification with the reason. Check the suppression list before trying that address again.
3. If status stays at `sent` on the Cloudflare provider, that provider exposes no delivery event for it — the UI states this. Verify with the recipient and a test to an address you control.
4. If it landed in their spam, check `Authentication-Results` on a test message (SPF/DKIM/DMARC must all pass) and read [deliverability.md](deliverability.md).

### Compose warns about a suppressed address

The address hard-bounced or complained before, so it is on the domain suppression list. Sending again risks your provider reputation. Verify the address with the recipient through another channel first. An admin can override the block, but overriding for a hard-bounced address is usually wrong — the address does not exist.

## Booking

### No slots are shown on a public page

Check, in order:

1. Booking is enabled (Admin → Settings feature toggle) and the event type is public.
2. The staff member has an availability schedule covering those weekdays, in the correct timezone.
3. A date override has not marked the days off.
4. Minimum notice: slots sooner than now + minimum notice are hidden.
5. Max bookings per day has not been reached, and existing bookings (plus buffers) are not covering the window.
6. The visitor's week view: slots are rendered in the visitor's timezone, so a day can appear empty in their timezone while slots exist on the adjacent host day. Check the neighbouring days.

### A visitor got `SLOT_TAKEN` (409)

Two visitors raced for the last slot. The write-time overlap check kept exactly one booking; the other visitor's slot was removed from the grid with a notice. This is correct behaviour — the visitor should pick another time. If it happens for a slot that looks free, check for a confirmed booking with buffers that covers it, or a booking in another event type for the same staff member (overlap is checked across the staff member's bookings).

### Times are off by hours

Bookings are stored in UTC. A consistent offset means a timezone mismatch: the schedule timezone (host), the visitor's browser timezone, or the owner calendar timezone. The confirmation email prints both the visitor and host times — compare them to find which side is wrong. DST transition weeks are handled by the slot engine and covered by unit tests; a wrong result there is a bug — file it with the host timezone, date, and expected vs shown times.

### Manage link does not work

Manage tokens are HMAC-signed with an expiry. An expired or altered link exposes no booking details. The staff member can copy a fresh manage link from the booking in their calendar/bookings list. Cancel frees the slot immediately; reschedule creates a new booking and marks the old one `rescheduled`.

### Reminders were not sent

Reminders are dispatched by Cron every 15 minutes into the reminders Queue at the configured offsets (default 24 h and 1 h). Check Admin → System for Queue depth and failed jobs, and confirm the sending provider is healthy — reminders use the same provider stack as other mail.

## PWA and notifications

### The install prompt does not appear

- The PWA is the mailbox owner app only; the admin panel and public booking pages are not installable surfaces and are never cached.
- On iOS Safari there is no `beforeinstallprompt`: use Share → Add to Home Screen. The in-app "Install app" item in Settings shows these instructions.
- Admins can see which staff were shown the prompt, not whether they installed — the platform does not expose that reliably.

### Push notifications do not arrive

- Check the user's notification setting (off / shared mailboxes only / all mail) in Settings.
- Check the OS/browser permission for the site; the app respects an OS-level denial.
- Confirm web push is enabled for the workspace (Admin → Settings).
- Push payloads contain sender and subject snippet only. Clicking a notification opens the thread.

### Offline mail looks stale

Offline reading shows previously loaded lists and threads, badged "You're offline — showing saved mail". Attachments are available offline only if previously downloaded. Offline sends sit in the on-device outbox until the app is opened online again — they are best-effort and per-device (see [pwa.md](pwa.md)). Use Settings → "Clear offline data" to reset the cache; the cache is also cleared on logout.

## Admin and system

### Free-tier meters are near a wall

Admin → Overview shows Workers requests vs 100,000/day, D1 storage vs 5 GB, and R2 vs 10 GB. The usual first wall is Queues operations (10,000/day free), then D1 writes (100,000/day). Options: reduce spam-driven inbound volume, tighten retention (trash/spam purge days), lower per-mailbox quotas, or move the Cloudflare account to Workers Paid ($5/mo) — required anyway for the Cloudflare sending provider. Capacity math: README "Cost and free-tier capacity".

### A mailbox is over quota

At 80% the owner sees a banner; at 100% compose is blocked for new attachments, but inbound mail is still accepted. Raise the quota in Admin → Mailboxes, or have the owner delete large mail and purge trash (Admin → System can purge trash immediately).

### Failed jobs in Admin → System

Retry from the System screen after fixing the cause (provider key, quota, malformed message). A send job that exhausts 3 retries flags the message `send_failed`; it does not retry forever. Note the job type and error when filing an issue.

### Still stuck

File a bug with the template in `.github/ISSUE_TEMPLATE/bug_report.md`. Include the surface (inbox/admin/booking/PWA), the exact error text, the provider involved, and the steps to reproduce. Never include API keys, tokens, `APP_SECRET` / `SETUP_TOKEN` values, or real message content.
