# Third-Party Components

MailSuite is an original, MIT-licensed build. This file records the third-party templates, blocks, libraries, and reference projects used or consulted, with their licences as recorded in PLAN.md §3, §9 (R9), and §17 (P0). Verify each licence file in its upstream repository before a public release, and update this file if a version or licence changes.

## Templates and UI blocks

| Component | Source | Licence | Use in MailSuite |
|---|---|---|---|
| shadcn/ui | https://ui.shadcn.com/ | MIT | Component system and CSS-variable token model. The official shadcn/ui Mail example is the structural model for the three-pane inbox (folders/nav, message list, reading pane, resizable panels, collapsible nav). Components are copied into the repository by the shadcn CLI and then owned and modified in-tree. |
| Base dashboard / landing template | `shadcnstore/shadcn-dashboard-landing-template` — https://github.com/shadcnstore/shadcn-dashboard-landing-template (Next.js version only) | MIT, Copyright 2025–2026 ShadcnStore | Chosen base template (PLAN.md §3): landing page, admin dashboard shell, mail app shell, calendar app shell, users app, auth pages, and charts pages. Demo data is removed and surfaces are re-wired to real data. |
| Hairline UI Booking block | https://hairlineui.com/ui/booking (installed via the shadcn CLI) | MIT, per the licence header in the block's files | The complete public booking flow: week slots rendered in the visitor's timezone, details form on the same surface, confirmation with `.ics` download, Google Calendar link, meeting link, and two-step cancel. Wired to the MailSuite API through its `getSlots` / `onBook` callbacks. Check the installed file header in-tree for the exact licence text. |
| Full Calendar (optional upgrade path) | `yassir-jeraidi/full-calendar` — https://github.com/yassir-jeraidi/full-calendar ; shadcn registry: `npx shadcn@latest add "https://calendar.jeraidi.dev/r/full-calendar.json"` | MIT | Not part of the v1 owner calendar (v1 uses the base template's calendar app). Documented upgrade path only, adopted if the v1 calendar proves insufficient: drag-and-drop rescheduling, day/week/month/year/agenda views, multi-user filtering. If it is installed, record the installed version here. |

## Reference projects (logic modelled, not copied wholesale)

| Project | Licence | How it was used |
|---|---|---|
| OpenReserve | MIT | Slot and conflict logic model for booking (PLAN.md §3, §8.2): times stored in UTC, availability rules as minutes after midnight in the host timezone, overlap checked again at the database write, buffer minutes honoured. The logic is re-implemented in MailSuite code. |
| Mailflare | AGPL-3.0 | Feature inspiration only. No code, copy, text, screenshots, or assets from Mailflare are used in MailSuite. MailSuite is a clean, original build under MIT. This note exists so the boundary is explicit for reviewers and contributors. |

## Libraries

| Library | Licence | Use |
|---|---|---|
| Next.js 16 | MIT | Application framework (App Router) for the app Worker. |
| OpenNext for Cloudflare (`@opennextjs/cloudflare`) | MIT | Adapts the Next.js build to run as a Cloudflare Worker. |
| `postal-mime` | MIT | Workers-compatible MIME parsing in the inbound Queue consumer (headers, body, attachments). |
| TipTap (`@tiptap/react`, `@tiptap/starter-kit`, `@tiptap/extension-link`) | MIT | Rich-text compose editor. Lazy-loaded so it stays out of the initial bundle. |
| Tailwind CSS v4 | MIT | Styling, using the template's CSS-variable theme tokens as the source of truth. |
| React / React DOM 19 | MIT | UI runtime (via Next.js). |

Other runtime and development dependencies are listed in `package.json` with their versions; their licences are those in their respective repositories / npm metadata. Run a licence and `npm audit` pass before a public release (PLAN.md §10.4, P6).

## Notes for contributors

- Do not add code, copy, or assets from AGPL-licensed projects, including Mailflare.
- When you vendor a new template, block, or library, add a row to this file in the same pull request: name, source URL, licence, copyright holder if stated upstream, and what it is used for.
- If a component's licence requires attribution in a specific form, follow the upstream licence file exactly and note the attribution location here.
