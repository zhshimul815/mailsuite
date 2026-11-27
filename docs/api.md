# API

MailSuite's owner app is built on the product's own JSON API under `/api/`. This page is an overview in OpenAPI-style markdown (PLAN.md §13.2), not a generated OpenAPI file. Endpoint behaviour follows PLAN.md; where a detail is an implementation choice, it is marked as such.

Conventions:

- Request and response bodies are JSON unless stated otherwise (attachment download and raw export are binary).
- Times are ISO-8601 UTC strings in JSON; booking start/end are stored in UTC.
- Errors return a JSON body with an error code/message and an HTTP status. Validation errors name the field. Provider errors are passed through with the provider's own message where the plan requires it (send path).
- Mutations require a same-origin request (CSRF: SameSite cookies plus an origin check on mutations, PLAN.md §10.4).

## Auth

| Method | How |
|---|---|
| Session (browser) | Passwordless OTP (6-digit) or magic link by email. On success the server sets an opaque session token in an HTTP-only, Secure, `SameSite=Lax` cookie. Sessions are rows in D1 with expiry and revocation; "sign out everywhere" and admin force-revoke are supported. |
| Personal API token (scripts) | Settings → Developer issues a personal token for the signed-in user. Send it as a bearer token: `Authorization: Bearer <token>`. A token grants access only to the token owner's mailboxes and bookings, with the same access level (`full` / `read_only`) as the owner has. Revoke a token in the same settings screen; revocation is immediate. |
| Setup token | Only for the one-time `/setup` bootstrap and the documented recovery flow. Not an API credential. See [security.md](security.md). |
| Public endpoints | No auth. Rate-limited per IP. Booking manage actions use an HMAC-signed token in the URL instead of an account. |

OTP rules: codes are crypto-random, hashed at rest, expire in 10 minutes, allow 5 attempts, and are rate-limited per email and per IP. A login email must belong to an active user or a pending invite.

## Mailboxes

| Endpoint (pattern) | Description |
|---|---|
| `GET /api/mailboxes` | Mailboxes the caller can access, with unread/total counters and quota usage |
| `POST /api/mailboxes` | Create a mailbox (admin, or staff if `can_create_mailboxes` permits). Creating a mailbox also creates its Email Routing rule through the Cloudflare API. |
| `GET /api/mailboxes/:id` | One mailbox: address, display name, kind, catch-all flag, quota, storage used, members |
| `PATCH /api/mailboxes/:id` | Update display name, signature, quota (admin), catch-all designation (admin) |
| Archive action on `/api/mailboxes/:id` | Archive a mailbox (admin) |
| `GET/PUT /api/mailboxes/:id/members` | Access matrix for the mailbox: members with `full` or `read_only` access (admin) |
| Aliases under `/api/mailboxes/:id/aliases` and domain alias endpoints | Create/delete aliases pointing at a target mailbox |

## Messages

List views read threads (threaded is the default; a single-message view is available via a display toggle).

| Endpoint (pattern) | Description |
|---|---|
| `GET /api/messages?mailbox=&folder=&label=&q=` | Thread/message list for a folder (`inbox`, `sent`, `drafts`, `spam`, `trash`, `archive`) or search. Search accepts the query syntax in the README: `from:`, `to:`, `in:`, `has:attachment`, `before:`, `after:`, `label:` plus free text (FTS5 over subject, sender, body text capped at 100 KB/message). |
| `GET /api/messages/:id` | One message: headers, sanitised HTML body, plain-text body, attachments list, delivery state for sent mail, labels, assignment and presence |
| `PATCH /api/messages/:id` | Read/unread, star, folder move (archive/trash/restore), label add/remove, assignment |
| Bulk action endpoint | Apply an action to a selection: mark read/unread, move, label, delete. Actions are applied server-side in one call; the UI applies them optimistically and restores rows on failure. |
| `GET /api/messages/:id/attachments/:attachmentId` | Download an attachment. Served by the App Worker after an auth + membership check, with `Content-Disposition: attachment` and a safe filename. No public R2 URLs exist. |
| `POST /api/messages/:id/block-sender` | Add the sender to the mailbox blocklist and apply the chosen action to existing mail (spam/trash) |
| Filters under `/api/mailboxes/:id/filters` | Ordered rules: match (from contains/equals, subject contains, has attachment, to alias/tag) → action (move to folder, apply label, star, mark read, skip inbox, delete) |
| Labels under `/api/mailboxes/:id/labels` | Label CRUD; colour from a fixed palette |

Drafts:

| Endpoint (pattern) | Description |
|---|---|
| `POST /api/drafts` / `PATCH /api/drafts/:id` | Create/update a server-side draft. The client autosaves about every 5 seconds after the last keystroke. Drafts are available across devices. |
| Delete draft action | Discards a draft |

## Send

```
POST /api/messages/send
```

Body: mailbox/From (any mailbox or alias the caller can access), `to`, `cc`, `bcc`, subject, HTML and plain-text bodies, attachment references (files already uploaded to R2 through the app's upload flow), and reply headers when replying/forwarding.

Behaviour:

- Creates the message row and an outbound Queue job with a 5-second delay — the UI's Undo cancels the job inside that window.
- The provider adapter sends; success stores the provider message ID and moves the message to Sent; failure keeps the message flagged `send_failed` with the provider's error, also written to `send_log`.
- Sending to a suppressed address returns a warning/blocked response by default (admin-overridable). See [providers.md](providers.md).
- The enforced domain footer, if enabled for the domain, is appended at send time below the sender's signature.
- Total attachment size guard: 25 MB.

## Bookings (owner)

| Endpoint (pattern) | Description |
|---|---|
| Event types under `/api/event-types` | CRUD: title, slug, duration, buffers, minimum notice, max per day, location, description, questions, public flag, colour |
| Availability under `/api/availability` | Schedules (IANA timezone, default flag), weekday rules (minutes after midnight), and per-date overrides (off / custom hours) |
| `GET /api/bookings` | Bookings list with upcoming/past/cancelled filters |
| Booking actions on `/api/bookings/:id` | Cancel (emails the visitor), mark `no_show`, read the visitor's answers |

## Public booking endpoints (no auth)

| Endpoint | Description |
|---|---|
| `GET /api/public/availability?username=&eventSlug=&weekStart=` | Slots for a week, as UTC start times. This is the `getSlots(weekStart)` data source for the booking block. Briefly cached; rate-limited. |
| `POST /api/public/book` | Create a booking (the block's `onBook`). Re-checks overlap in a D1 transaction at write time. Returns `409` with code `SLOT_TAKEN` if the slot was taken. On success, confirmation and notification emails are queued and the response includes the manage-link path. |
| Manage endpoints under `/api/public/manage/:signedToken` | Read the booking, cancel it, or reschedule it (creates a new booking and marks the old one `rescheduled`). The token is an HMAC over the booking ID plus expiry, keyed by the instance secret. |

## Provider event webhooks (inbound to MailSuite)

These endpoints receive delivery events from sending providers. They are not called with a session or API token; each verifies its provider's signature.

| Endpoint | Source | Verification | Events |
|---|---|---|---|
| `POST /api/provider-events/resend` | Resend webhooks | Svix signature | `email.sent`, `email.delivered`, `email.bounced`, `email.complained`, `email.delivery_delayed` |
| `POST /api/provider-events/ses` | Amazon SNS (SES notifications) | SNS signature; handles subscription confirmation | Bounce, Complaint, Delivery, DeliveryDelay |

Effects: a `delivery_events` row is written, the message's `delivery_status` is rolled up (`queued → sent → delivered | bounced | complained | delayed | failed`), hard bounces and complaints add the recipient to the domain suppression list, and a bounce creates a delivery-failure notification in the sender's mailbox. Cloudflare Email Sending exposes limited post-send events; where none exist, status remains `sent`. Setup: [providers.md](providers.md).

## Outbound webhooks (MailSuite → your endpoint)

Configured in Admin → Webhooks: URL, event list, enabled flag. The signing secret is stored encrypted.

Events:

| Event | Fired when |
|---|---|
| `mail.received` | A message is stored by the inbound consumer |
| `mail.sent` | A message is sent through a provider |
| `booking.created` | A public booking is created |
| `booking.cancelled` | A booking is cancelled (by visitor or owner) |

Delivery and signing:

- Deliveries run through the reminders Queue with retries; delivery attempts are recorded (`webhook_deliveries`: status, attempts, next retry time). The hourly Cron retries deliveries that are due.
- Each delivery is HMAC-signed with the webhook's secret. Verify the signature header on your receiver before trusting the payload; the header name and payload format ship with the webhook implementation — treat the signature check as mandatory, and rotate the secret in Admin → Webhooks if it leaks (update your receiver at the same time).
- Payloads contain identifiers and metadata needed to fetch details through the API with a personal API token; they do not contain provider keys or other secrets.

## Rate limits

- Public booking and availability endpoints: per-IP limits.
- OTP endpoints: per-email and per-IP limits.
- Operators can add Cloudflare rate-limit rules in front of public endpoints; the product-side limits above apply regardless.

## Stability note

This API is the product's own app API, versioned by the release you deploy. Personal API tokens are scoped to one user's access; there is no public developer platform, no OAuth app registry, and no multi-workspace API in v1 (one instance = one team).
