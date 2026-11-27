## What this changes

<!-- One or two sentences, plus the surface(s) affected: inbox / compose / admin / wizard / booking / PWA / API / docs. -->

## Why

<!-- Link the issue if there is one. -->

Closes #

## Checks

- [ ] `npm run lint` passes
- [ ] `npm run typecheck` passes
- [ ] `npm test` passes (note which suites: core / email / booking)
- [ ] Migrations, if any, apply cleanly to a fresh local D1 (`npm run db:migrate:local`, `npm run smoke:d1`)
- [ ] New behaviour is covered by a test or by a documented manual check

## Plan and docs

- [ ] Behaviour matches PLAN.md, or PLAN.md is updated in this PR where the decision changed
- [ ] Docs updated where behaviour changed (README / `docs/…`)
- [ ] New third-party component, template, or block recorded in `THIRD_PARTY.md` with its licence
- [ ] No code, copy, or assets from AGPL-licensed projects

## Interactions (if UI changed)

- [ ] Uses the motion tokens from PLAN.md §11.1 — no ad-hoc durations or easings
- [ ] Checked in light and dark themes
- [ ] Checked with `prefers-reduced-motion: reduce`
- [ ] Skeletons match the final layout geometry (no layout shift)
- [ ] Empty and error states included for new views

## Security

- [ ] No secrets, API keys, tokens, or real mail content in code, tests, fixtures, or this PR description
- [ ] Stored secrets remain write-only (no API returns a saved key or token)
- [ ] Admin mutations check the caller's role server-side
