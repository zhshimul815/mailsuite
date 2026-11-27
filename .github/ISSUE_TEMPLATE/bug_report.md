---
name: Bug report
about: Report something that does not work as documented
title: "[Bug] "
labels: bug
assignees: ""
---

## What happened

<!-- What did you do, what did you expect, and what happened instead? -->

## Surface

<!-- Tick one: inbox / compose / admin / setup wizard / public booking page / booking manage link / PWA / API / provider events -->

- Surface:
- Sending provider (if sending is involved): Resend / Amazon SES / Cloudflare Email Sending / none
- MailSuite version or commit:
- Cloudflare plan: Free / Workers Paid

## Steps to reproduce

1.
2.
3.

## Exact error text

<!-- Copy the error exactly as shown in the UI, the wizard, the send log, or Admin → System. -->

```

```

## Checks already done

<!-- For example: DNS checklist state in the wizard, delivery timeline in Sent, Admin → System queue depth, token self-test result. -->

## Environment

- Browser / device (for PWA issues, include OS and whether the app was installed):
- Host timezone and visitor timezone (for booking time issues):

## Do not include

- API keys, the Cloudflare API token, `APP_SECRET`, or `SETUP_TOKEN` values
- Real message bodies, real recipient addresses, or other private mail content

Redact addresses where you can. A maintainer may ask you to share redacted headers (`Authentication-Results` only) for a deliverability bug.
