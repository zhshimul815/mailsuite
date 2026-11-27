# Extending MailSuite

MailSuite is MIT-licensed and self-hosted. Day-to-day changes (branding, quotas, toggles, booking page, custom CSS) are admin settings — see [configuration.md](configuration.md). Everything else is code you own: there is no plugin paywall, no pro tier, and the product collects no telemetry.

This page documents the supported extension points from PLAN.md §5.7 and §13.2.

## Add a sending provider

Implement the `SendingProvider` interface and register the implementation in the provider registry. A new provider is one file plus a registry entry.

```ts
interface SendingProvider {
  id: 'resend' | 'ses' | 'cloudflare' | string;
  validateConfig(cfg): Promise<{ ok: boolean; errors: string[] }>;
  send(msg: ProviderMessage): Promise<{ providerMessageId: string }>;
  // throws ProviderError with a user-safe message + raw detail
  requiredDns(domain): DnsRecord[];
  limits(): { daily?: number; monthly?: number; note: string };
}
```

`ProviderMessage` fields: `from`, `to[]`, `cc[]`, `bcc[]`, `subject`, `html`, `text`, `headers` (including Message-ID, In-Reply-To, References), and `attachments` (R2 keys — the adapter fetches and inlines them; SES-style providers build raw MIME).

Requirements for a provider implementation:

1. **Validate live.** `validateConfig` must make a real call or check against the provider so the wizard can surface the provider's own error during setup — the wizard pattern is: validate credentials, write `requiredDns` records through the Cloudflare API, verify, test send.
2. **Errors are never silent.** Throw `ProviderError` with a user-safe message and the raw provider detail. Send failures are written to `send_log` and shown in compose; a provider that swallows errors breaks that contract.
3. **State your limits.** Return daily/monthly limits and a plain note from `limits()` so the wizard and the provider card can display them, as the built-in providers do (Resend 100/day on free; SES sandbox 200/day).
4. **Store secrets encrypted.** Provider config is stored as encrypted JSON in `sending_providers.config_enc` (AES-GCM, key material from `APP_SECRET`). Never log a key, and never return a stored key from any API. Config is write-only in the UI.
5. **Delivery events, if the provider has them.** Add a signed event endpoint under `/api/provider-events/<provider>` following the Resend (Svix) and SES (SNS) examples: verify the signature, write `delivery_events`, roll up `delivery_status`, and feed the suppression list on hard bounce/complaint. If the provider has no events, say so in the provider card — status stays at `sent`, as with Cloudflare Email Sending.
6. **DNS.** Return every record the wizard must verify from `requiredDns`, including DKIM and the SPF include, so the SPF merge and DMARC checks keep working.

Built-in reference implementations: Resend, Amazon SES, Cloudflare Email Sending. Provider behaviour and setup: [providers.md](providers.md).

## Webhooks

Outbound webhooks are the integration seam for Zapier, n8n, and custom code.

- Configure in Admin → Webhooks: URL, events, enabled flag. The signing secret is stored encrypted.
- Events: `mail.received`, `mail.sent`, `booking.created`, `booking.cancelled`.
- Deliveries go through the reminders Queue with retries and are recorded in `webhook_deliveries`; the hourly Cron retries due deliveries.
- Each delivery is HMAC-signed with the webhook's secret. Receivers must verify the signature before acting on a payload.

Endpoint list, payload expectations, and personal-token follow-up reads: [api.md](api.md#outbound-webhooks-mailsuite--your-endpoint).

To add an event: emit it at the point the built-in events are emitted (inbound consumer for received mail, send path for sent mail, booking create/cancel paths), add it to the webhook event list in the admin UI, and document it in [api.md](api.md) in the same change. Keep payloads to identifiers and metadata — no secrets, no full message bodies by default.

## Personal API tokens and the JSON API

The owner app runs on the product's own JSON API (`/api/…`, session auth). A personal API token (Settings → Developer) allows scripted access to messages and bookings for the token owner's mailboxes, at the owner's own access level.

- Use tokens for scripts and integrations instead of automating the browser UI.
- A token cannot exceed its owner's mailbox access (`full` / `read_only`), cannot read admin settings or stored provider keys, and can be revoked in Settings with immediate effect.
- Full surface: [api.md](api.md).

There is no OAuth app registry or multi-workspace API in v1: one instance is one team.

## Theming

Theming uses Tailwind CSS v4 plus the shadcn CSS-variable token system. The base template's theme tokens are the single source of truth.

- Re-theme by editing the CSS variables (background, foreground, accent, border, radius, and the component tokens defined by the template/theme). All components use the variables, so dark and light themes and the admin accent picker keep working.
- The admin accent picker writes the same variables a developer can set in code — UI branding and code theming do not diverge.
- Motion is also tokenised (PLAN.md §11.1): `--dur-instant` 80 ms, `--dur-fast` 140 ms, `--dur-med` 220 ms, `--dur-slow` 320 ms; easings `--ease-out`, `--ease-in-out`, `--ease-spring`; 24 ms stagger, max 6 items. Use the tokens; do not add ad-hoc durations. `prefers-reduced-motion: reduce` flattens non-essential motion globally and must keep working.
- Custom CSS (Admin → Settings) is the bridge for non-developers: CSS a developer writes can be pasted by an admin. It is scoped under a wrapper class, sanitised (no `</style>` breakout, no external `@import` except whitelisted fonts), and applies to the owner app and the public booking page.

## Configuration in code

- Infrastructure: Wrangler bindings, `APP_NAME`, and the Worker secrets `APP_SECRET` / `SETUP_TOKEN`. Table: [configuration.md](configuration.md).
- Product defaults (retention, caps, reminder offsets, OTP limits) have defaults in code and, where PLAN.md §13.1 defines one, an admin setting that overrides them. When you add a setting, add the code default, the admin field, and the row in [configuration.md](configuration.md) together.

## What not to extend against

- Do not build on the Email Worker's internals. It is deliberately minimal (write raw mail to R2, enqueue, return) and its name is fixed because routing rules target it.
- Do not read D1 tables that store encrypted secrets expecting plaintext; go through the secret module.
- Do not add telemetry or phone-home behaviour. The product's no-telemetry property is a documented feature.
- Do not copy code, copy, or assets from AGPL-licensed projects (see [../THIRD_PARTY.md](../THIRD_PARTY.md)). Record every new third-party component in `THIRD_PARTY.md` in the same pull request.
