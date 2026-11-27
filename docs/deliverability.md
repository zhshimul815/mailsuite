# Deliverability

Plain-language guide for operators. MailSuite automates the DNS records below, but inbox placement is never guaranteed: reputation belongs to your domain and your sending provider account (PLAN.md R8). This product does not promise that mail will land in the inbox.

## The three records

All three are about proving that mail claiming to be from your domain really is from a sender you authorised.

### SPF — who may send for your domain

SPF is a TXT record at the top of your domain that lists which services may send mail using your domain in the envelope (return-path) address.

MailSuite writes one merged record, for example:

```
v=spf1 include:_spf.mx.cloudflare.net include:<your provider's include> ~all
```

- There can only be one SPF record. If you add another sending service later, its `include:` goes into this same record — a second SPF record breaks SPF.
- SPF has a limit of 10 DNS lookups. The wizard checks this when it merges records.
- `~all` means "anything not listed is suspicious" (soft fail). That is the setup default.

### DKIM — a signature on each message

DKIM adds a cryptographic signature to outgoing mail. The receiving server checks it against a public key published in your DNS. If the signature matches, the message was sent by a holder of the private key and was not altered in transit.

- Your provider holds the private key and signs; the public key (or a CNAME pointing at it) lives in your DNS.
- Resend issues its DKIM record; SES issues 3 DKIM CNAMEs; Cloudflare Email Sending specifies its own records. The wizard writes whichever your provider requires.
- A message with a failing DKIM check looks forged to the receiver, even if SPF passes.

### DMARC — what to do when the checks fail, and reports

DMARC is a TXT record at `_dmarc.<your domain>`. It tells receivers what to do when a message claims to be from your domain but fails SPF/DKIM alignment, and where to send reports.

MailSuite publishes this at setup:

```
v=DMARC1; p=none; rua=mailto:dmarc@<your domain>
```

- `p=none` means "deliver as usual, but send me reports". It is the monitoring stage: nothing is blocked yet, and you can see who is sending as your domain.
- The reports (`rua`) go to `dmarc@<your domain>`, which must route to a mailbox or the catch-all, or the reports go nowhere useful.
- After a few weeks of clean reports — all legitimate mail passing, no unknown senders you care about — tighten the policy:
  - `p=quarantine`: failing mail goes to spam.
  - `p=reject`: failing mail is refused.
- Move one step at a time. Tightening DMARC while a legitimate service (a newsletter tool, a CRM) still sends as your domain without proper SPF/DKIM will send that mail to spam or get it rejected.

Alignment: DMARC needs the domain in the visible From header to match the domain that SPF or DKIM verified. The wizard's baseline for every provider is: SPF aligned, DKIM signing on, DMARC published. A domain does not finish setup without DMARC present.

## What the setup wizard does for you

1. Writes the MX records for receiving (Cloudflare Email Routing).
2. Merges SPF into a single record and shows a diff if one already existed.
3. Writes your provider's DKIM records.
4. Publishes DMARC at `p=none` with reports to your domain.
5. Sends a real test email. Check its headers at the receiving side: `Authentication-Results` should show `spf=pass`, `dkim=pass`, and `dmarc=pass`. If any shows `fail`, fix that before sending real mail — see [troubleshooting.md](troubleshooting.md).

## Reputation — the part DNS cannot fix

Receivers (Gmail, Outlook, Yahoo) also judge your history:

- **Your provider account is yours.** Resend, SES, and Cloudflare accounts, quotas, and any account review belong to the operator, not to MailSuite. A new SES account starts in the sandbox (200/day, verified recipients only) until AWS grants production access.
- **Bounces hurt.** Repeatedly sending to addresses that do not exist damages reputation. MailSuite's suppression list exists for this: hard bounces and complaints are suppressed automatically, and compose blocks re-sending to them by default. Do not override the block to retry a hard-bounced address.
- **Complaints hurt more.** A recipient marking mail as spam is the strongest negative signal. Send only to people who expect mail from you.
- **This is a mailbox product, not a bulk sender.** Newsletters and bulk campaigns are out of scope by design (PLAN.md §16.2). Bulk sending from a mailbox domain endangers the domain's reputation for ordinary mail.
- **Warm up gradually.** A brand-new domain or provider account that suddenly sends at full volume looks like a compromised account. Ramp up over days.
- **Watch the admin delivery report.** Sent, delivered %, bounced %, complaints, top bounce reasons, and top bouncing recipient domains, per domain/provider/day. A rising bounce rate is an early warning — investigate the list quality before the provider restricts the account.
- **Content still matters.** Accurate subject lines, a real From name, and a plain-text part alongside HTML (MailSuite sends both) are baseline hygiene, not tricks.

## Checking a problem message

1. Open the message in Sent: its delivery state and event timeline show accepted, delivered, delayed, or bounced with the provider's reason.
2. Check the admin delivery report for the day — is this one message, one recipient domain, or everything?
3. Check the suppression list before re-sending.
4. If mail is going to spam at one receiver, send a test to an address you control there and inspect `Authentication-Results` in the raw headers.
5. Confirm in Admin → Domains that SPF, DKIM, and DMARC still verify — a DNS change outside MailSuite (another tool editing the zone) is a common cause of a sudden failure.
