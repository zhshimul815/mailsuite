# Sending Providers

Outbound mail is sent through one provider per domain. Inbound mail does not use these providers — it arrives through Cloudflare Email Routing (see [email-routing.md](email-routing.md)).

Providers are implementations of the `SendingProvider` interface (see [extending.md](extending.md)). All sends, successes, and failures are written to `send_log` (provider, message ID, status, error, latency). A provider rejection is surfaced in compose and in the send log with the provider's own error — sends never fail silently.

Deliverability baseline for every provider: SPF aligned, DKIM signing on, DMARC published. The wizard does not let a domain finish setup without a DMARC record; it can create one through the Cloudflare API. Plain-language background: [deliverability.md](deliverability.md).

## Comparison

| | Resend | Amazon SES | Cloudflare Email Sending |
|---|---|---|---|
| Config | API key + verified domain in Resend | Access key ID + secret + region | No key — `send_email` binding on the App Worker |
| Wizard validation | Live API call with the key | SES `GetAccount` / `GetSendQuota` | Plan capability verified by a test send |
| DNS the wizard verifies | Resend-issued DKIM, SPF include, DMARC | SES DKIM CNAMEs (×3), SPF include `amazonses.com`, MAIL FROM (recommended), DMARC | Domain onboarded to Email Sending; DKIM/SPF records Cloudflare specifies |
| Limits surfaced in the UI | Free tier 3,000/month, 100/day; daily counter shown | Sandbox by default: 200/day, verified recipients only (see below) | Requires Workers Paid ($5/mo) |
| Delivery events | Webhooks to `/api/provider-events/resend` (Svix signature verified) | SNS notifications to `/api/provider-events/ses` (SNS signature verified) | Limited post-send events; where unavailable, status stays at `sent` and the UI says so |
| Notes | Transactional-mail positioning; sustained human mailbox sending may attract account review (PLAN.md R2) | Production access is AWS's decision and timeline | Beta (PLAN.md R4); destination restrictions are checked at wizard time and shown, not assumed |

## Resend

Setup (wizard step 5):

1. Create or sign in to a Resend account and verify your domain in Resend.
2. Create an API key in Resend.
3. In the wizard, select Resend for the domain and paste the key. The wizard validates it with a live API call.
4. The wizard writes the Resend-issued DKIM record(s) and merges the Resend SPF include into the domain's single SPF record through the Cloudflare API, and ensures DMARC exists.
5. Run the wizard's test send (step 6) to an external address.

Limits: the Resend free tier is 3,000 emails/month with a 100/day cap. The wizard and the provider card state this, and the provider's daily counter is shown in the admin UI.

Delivery events: configure Resend webhooks for `email.sent`, `email.delivered`, `email.bounced`, `email.complained`, and `email.delivery_delayed` pointing at:

```
https://<your-app-domain>/api/provider-events/resend
```

The endpoint verifies the Svix signature. Events update the message's `delivery_status` and the `delivery_events` timeline. See [api.md](api.md).

## Amazon SES

Setup (wizard step 5):

1. Create an IAM user or role with permission to send through SES in your chosen region, and create an access key.
2. Verify the domain identity in SES.
3. In the wizard, select Amazon SES and enter the access key ID, secret, and region. Credentials are validated via SES `GetAccount` / `GetSendQuota` and stored AES-GCM-encrypted.
4. The wizard writes the DNS through the Cloudflare API: 3 SES DKIM CNAMEs, the SPF include for `amazonses.com`, DMARC, and — recommended — a custom MAIL FROM subdomain `mail.<domain>` with its SES-issued MX and SPF records.
5. Complete the sandbox step below, then run the test send.

### SES sandbox

New SES accounts start in the sandbox:

- 200 emails/day maximum.
- You can only send to verified recipient addresses.

The wizard detects sandbox status via `GetAccount` and shows a dedicated step: an explanation, a link and checklist for requesting production access in the AWS console, and a re-check button. Production access approval is AWS's timeline (often about 24 hours, sometimes denied — PLAN.md R3). Until production access is granted, expect test sends to unverified external addresses to be rejected by SES, and expect that rejection to appear verbatim in the test-send result and the send log.

### SES delivery notifications (SNS)

Delivery reporting for SES uses Amazon SNS notifications: Bounce, Complaint, Delivery, and DeliveryDelay.

1. Create an SNS topic in the same AWS region as the SES identity.
2. Configure the SES identity's notification settings to publish Bounce, Complaint, and Delivery notifications to that topic (include original message headers where SES offers the option).
3. Subscribe the MailSuite endpoint to the topic over HTTPS:

   ```
   https://<your-app-domain>/api/provider-events/ses
   ```

4. Confirm the subscription. The endpoint verifies SNS signatures and handles the subscription-confirmation message; the wizard offers one-click SNS topic and subscription setup guidance.

Events update `delivery_status` and `delivery_events`. Hard bounces and complaints feed the suppression list (below).

## Cloudflare Email Sending

Setup (wizard step 5):

1. Your Cloudflare account must be on Workers Paid ($5/mo). The wizard states this before you select the provider and hard-stops on a free plan with that explanation.
2. Onboard the domain to Cloudflare Email Sending. The wizard uses the stored Cloudflare API token (Account · Email Sending · Edit scope — see [email-routing.md](email-routing.md)) where the API allows it.
3. The wizard verifies the DKIM/SPF records Cloudflare specifies for the domain.
4. Capability is verified by a real test send through the `send_email` binding.

Binding: the App Worker needs a `send_email` binding. No API key is stored for this provider.

Beta note (PLAN.md R4): Cloudflare Email Sending is in beta. Its API and sending restrictions may change, and the binding has destination restrictions (verified addresses vs onboarded domains). The wizard checks the current constraint against Cloudflare's documentation at setup time and shows the exact constraint to the operator rather than assuming it. If the beta's restrictions make general sending impossible, use Resend or SES for that domain — providers are selected per domain, so domains can differ.

Delivery events: Cloudflare Email Sending exposes limited post-send events. Where no delivered/bounced event is available, the message status stays at `sent` and the UI states that delivery was not confirmed, rather than implying delivery.

## DNS records table

What the automation writes or verifies, per domain (PLAN.md §6.3). Provider rows differ by the domain's selected provider.

| Record | Type | Value (pattern) | Owner |
|---|---|---|---|
| MX ×3 | MX | `route1.mx.cloudflare.net`, `route2.mx.cloudflare.net`, `route3.mx.cloudflare.net` (priorities per Cloudflare) | Email Routing (inbound) |
| SPF | TXT `@` | `v=spf1 include:_spf.mx.cloudflare.net include:<provider include> ~all` — a single merged record | Routing + provider |
| DKIM | CNAME/TXT ×1–3 | Provider-issued (Resend: per Resend; SES: 3 CNAMEs; Cloudflare: per Cloudflare Email Sending) | Provider |
| DMARC | TXT `_dmarc` | `v=DMARC1; p=none; rua=mailto:dmarc@<domain>` at setup; tighten to `quarantine` / `reject` later (see [deliverability.md](deliverability.md)) | App |
| MAIL FROM (SES, recommended) | MX + TXT on `mail.<domain>` | SES-issued | SES |

SPF rules the automation follows: there is only ever one SPF record per domain; a pre-existing SPF is merged and the wizard shows a diff before writing; the 10-DNS-lookup SPF limit is checked.

## Delivery reporting and suppression (all providers)

A send being accepted by the provider is not delivery (PLAN.md §5.7.1).

- Statuses on a message: `queued → sent → delivered | bounced | complained | delayed | failed`. Send-time provider rejection is a separate state from a post-send bounce, in both the UI and stats.
- Sent view: every message shows its delivery state; the reading pane shows the full event timeline with the provider's reason in plain language for a bounce.
- A bounce also creates a notification in the sender's mailbox: "Your message to X could not be delivered — reason".
- Admin → delivery report: per domain/provider/day — sent, delivered %, bounced %, complaints, top bounce reasons, top bouncing recipient domains.
- Suppression: hard bounces and complaints automatically add the recipient to a per-domain suppression list. Compose warns before sending to a suppressed address and blocks by default; an admin can override.
- Queue retries: the outbound Queue retries a failed send 3 times with backoff before the message is flagged as failed (dead-letter flag).

## Switching providers

Providers are selected per domain (`domains.sending_provider_id`). Switching a domain's provider re-runs the DNS verification sub-wizard: the new provider's DKIM/SPF records are written and verified, credentials are validated live, and a test send is required before the domain is marked active on the new provider. Mail already sent through the old provider keeps its original `send_log` and delivery history.
