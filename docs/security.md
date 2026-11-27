# Security

Security model for a self-hosted MailSuite instance, from PLAN.md §10. The operator runs the product on their own Cloudflare account with their own provider keys and their own domain reputation. There is no hosted version and no telemetry.

## Authentication

Passwordless only. There are no passwords in MailSuite.

- Sign-in is by 6-digit one-time code or magic link, delivered by email to the user's login address.
- A login email must belong to an active user or a pending invite.
- Codes: crypto-random, hashed at rest, 10-minute expiry, maximum 5 attempts, rate-limited per email and per IP.
- Invite tokens are hashed, expire after 7 days, and are single-purpose (`login` / `invite` purposes are separated for OTP rows).
- Sessions: an opaque token in an HTTP-only, Secure, `SameSite=Lax` cookie, backed by a session row in D1 with expiry and revocation. Users can "sign out everywhere" in Settings; an admin can force-revoke a staff member's sessions.
- Role checks are enforced server-side on every admin mutation. Roles: owner, admin, staff (capability table in PLAN.md §7.1). The UI hiding a button is not the control — the API check is.

## The bootstrap problem and the setup token

The first sign-in cannot use email OTP: no sending provider exists yet. MailSuite solves this with a setup token (PLAN.md §10.3).

- Deploy sets a `SETUP_TOKEN` Worker secret.
- `/setup` accepts the token once, creates the workspace and owner account, and sets `workspaces.setup_completed_at`. From that moment the token path is permanently disabled and the endpoint returns 404.
- After a provider is configured (wizard step 6), the owner sets their login email and all later authentication is OTP / magic link.
- **Recovery**: if the owner is locked out later, the documented flow is to re-set `SETUP_TOKEN` with Wrangler and set the `RECOVERY_MODE` flag. `/setup` then re-opens for owner recovery only — it does not create a second workspace. Remove the flag immediately after recovery. Step-by-step: [deployment.md](deployment.md#recovery-and-lockout).
- Treat `SETUP_TOKEN` like a root password before setup completes: long, random, set through `wrangler secret put`, never committed, never shared in chat or an issue.

## Secrets at rest

- The Cloudflare API token, Resend API key, SES secret, and webhook secrets are **AES-GCM-encrypted** in D1, with key material derived from the `APP_SECRET` Worker secret: per-value IV, ciphertext in the database (the PushKit pattern).
- Secrets are write-only in the UI. Entering a new value replaces the old one; no API returns a stored secret value. The Cloudflare connection screen shows only the token's last 4 characters and its status.
- `send_log` and the audit log record that a key changed, never the key.
- `APP_SECRET` rotation invalidates every stored encrypted value. It is a planned maintenance operation, not a routine rotation — see [deployment.md](deployment.md#token-rotation).

## Application security

- **CSRF**: SameSite cookies plus an origin check on mutations.
- **Rate limits**: public booking endpoints, the public availability endpoint, and the OTP endpoints are rate-limited (per IP; OTP also per email). The availability endpoint is also cached briefly to protect D1 reads.
- **Mail rendering**: all incoming HTML is sanitised against an allowlist before it reaches the DOM. Scripts, forms, event handlers, and `javascript:` URLs are stripped; iframes are not allowed in v1. Sanitised mail renders in a sandboxed iframe (`sandbox=""`) under a separate CSP.
- **Remote images are blocked by default**, which also blocks tracking pixels. Showing images is a per-message, per-sender, or admin-default choice.
- **Attachments**: content-type sniffing; executable types carry a warning banner; downloads are served by the App Worker after an auth and mailbox-membership check, with `Content-Disposition: attachment` and a safe filename. There are no public R2 URLs.
- **Headers**: a strict Content-Security-Policy, `X-Content-Type-Options`, and related headers are set in middleware.
- **Custom CSS** (admin setting) is scoped under a wrapper class and sanitised: no `</style>` breakout, no external `@import` URLs except whitelisted fonts. Only admins can set it.
- **Signed links**: booking manage links are HMAC-signed over the booking ID plus expiry, keyed by the instance secret. Webhook deliveries are HMAC-signed with the webhook's secret. Provider event endpoints verify their provider's signature (Resend: Svix; SES: SNS) before acting on an event.
- **Audit log**: token changes, domain add/remove, provider/key changes, role changes, invites, mailbox create/archive, member grants, settings changes, and booking toggles are written to `audit_log`. It is admin-only and read-only in the UI.
- **Dependencies**: the lockfile is committed. Release hardening includes an `npm audit` pass and a review of every dependency that touches mail parsing or rendering (PLAN.md §10.4, P6).

## Abuse boundaries

- **Inbound**: Cloudflare Email Routing performs upstream spam/virus checks. Inside the app, a lightweight scorer and per-mailbox block/allow lists and filter rules set folder placement. Unknown recipients on a domain without a catch-all are accepted-then-discarded, so the instance does not generate backscatter bounces.
- **Outbound**: the instance sends only user mail, booking mail, invites, and auth mail, through the operator's own provider keys. Per-provider daily counters are tracked and displayed. Hard bounces and complaints feed a suppression list that blocks re-sending by default.
- **Bulk sending is out of scope by design.** Using an instance for newsletters or campaigns endangers the operator's domain and provider account, and is not a supported use.
- Hosted-version abuse controls are out of scope because there is no hosted version in this plan.

## Operator responsibilities

- Keep `APP_SECRET` and `SETUP_TOKEN` in a password manager / secret store, not in the repository.
- Use the exact scoped Cloudflare token (least privilege — [email-routing.md](email-routing.md)) and rotate it if it may have leaked; replace it in Admin → Cloudflare connection and revoke the old token in Cloudflare.
- Keep the domain's SPF, DKIM, and DMARC records intact; other tools editing the same zone can silently break sending (see [deliverability.md](deliverability.md)).
- Back up D1 and R2 together; a restore with a different `APP_SECRET` cannot decrypt stored provider keys (see [deployment.md](deployment.md#backup-and-restore)).
- Apply updates: pull, run migrations, redeploy both Workers.

## Reporting a vulnerability

Do not open a public issue with exploit details, secrets, or real mail content. Contact the repository maintainers privately through the channel named in the repository's GitHub Security tab / `SECURITY.md` if present; if none is listed, open a minimal public issue that says only that you have a security report and how to reach you, with no details. Include affected version, surface, and impact in the private report.
