# Booking

Public booking pages for each staff member, built on the Hairline UI Booking block and wired to the MailSuite API through the block's `getSlots` / `onBook` callbacks. Booking can be turned off for the whole workspace in Admin → Settings (feature toggle), which hides all booking UI and disables the public pages.

## URLs

| Page | URL | Auth |
|---|---|---|
| Staff booking index (their public event types) | `/book/[username]` | None |
| Event booking page | `/book/[username]/[eventSlug]` | None |
| Cancel / reschedule | `/book/manage/[signedToken]` | Signed token in the link, no login |

Public endpoints are rate-limited per IP. The availability endpoint is cached briefly to protect D1 reads (PLAN.md §10.4).

## Event types

Created by the event owner (a staff member) in the owner app under Booking → Event types.

| Field | Notes |
|---|---|
| Title, slug | The slug is the `[eventSlug]` in the public URL |
| Duration (minutes) | Length of each booking |
| Buffer before / buffer after (minutes) | Blocked time around each booking; honoured by slot generation |
| Minimum notice (hours) | Slots starting sooner than now + minimum notice are not offered |
| Max bookings per day | Days at the cap offer no further slots |
| Location type | `link`, `phone`, `in_person`, or `custom`, plus a location value (for example a meeting link) |
| Description | Shown on the public page |
| Public on/off | Off removes the event type from the public index and page |
| Colour | Used for the booking in the owner calendar |
| Custom questions | List of questions: label, type (`text`, `textarea`, `select`), required flag. Stored as JSON on the event type; answers are stored on the booking. |

Booking form (visitor): name and email (required), notes (optional), plus the event type's custom questions. Answers appear in the owner calendar event, the bookings list, and the notification email.

## Availability

- Schedules belong to a staff member. V1: one default schedule per staff member, plus named schedules if needed; availability is per staff member, not per event type.
- A rule is: weekday (0–6), start minute, end minute — minutes after midnight in the schedule's timezone.
- The schedule stores an IANA timezone (for example `Asia/Dhaka`, `Europe/London`). Working hours are the staff member's hours in that timezone.
- Overrides are per date: a day off (no slots) or custom hours (replaces that day's rules).

Owner UI: Booking → Availability, on the template calendar shell.

## Slot generation

Modelled on OpenReserve (MIT) — see [../THIRD_PARTY.md](../THIRD_PARTY.md). All times are stored and compared as UTC instants; conversion to a timezone happens only at display.

For each day in the requested week, from the visitor's view:

1. Build the host-local day window from the availability rules, in the host timezone.
2. Apply overrides: day off removes the window; custom hours replace it.
3. Generate candidate slots: window start + k × (duration + buffer after), respecting buffer before.
4. Drop a slot if: it starts before now + minimum notice; it overlaps an existing confirmed booking; or the day already has the maximum bookings for that event type.
5. Return slot start times in UTC. The public page renders them in the visitor's timezone.

DST: weekday windows are constructed in the host timezone using `Intl` APIs and each candidate is converted to UTC, so transition weeks produce the slots a hand calculation in the host timezone predicts. The slot engine has unit tests over DST transition weeks (PLAN.md §8.2, §14).

### Double-booking protection

The slot list is advisory. The guarantee is at write time: booking creation runs in a D1 transaction that re-checks overlap for that staff member's confirmed bookings (`existing.start < newEnd AND existing.end > newStart`) and inserts only if the slot is still clear. On conflict the API returns `409 SLOT_TAKEN`, the slot is removed from the grid, and the visitor sees a plain-language notice and can pick another time.

## Booking flow (visitor)

1. Open `/book/[username]`, pick an event type (or open the event URL directly).
2. Pick a day; the slot grid animates in, rendered in the visitor's timezone.
3. Pick a time; the surface moves to the details form with the chosen time kept visible on the summary.
4. Submit name, email, notes, and any custom questions.
5. Confirmation state shows the event, the time in the visitor timezone (and the host timezone), and the location, with buttons for the `.ics` download and a Google Calendar link.

Week navigation slides the grid; loading weeks show slot-shaped skeletons in the grid positions.

## Emails

All booking email is sent through the product's own sending provider stack (see [providers.md](providers.md)), with branding from the admin settings.

| Email | To | Contents |
|---|---|---|
| Confirmation | Visitor | Event, time in the visitor timezone (and host timezone), location/link, `.ics` attached, manage link (cancel/reschedule) |
| Notification | Staff member | The same details, inserted into their MailSuite inbox |
| Reminder | Visitor, plus a staff copy in their inbox | Sent by Cron/Queue at configurable offsets; default 24 h and 1 h before. Admin default with a per-event override. |
| Cancellation / reschedule | Both parties | New state; new `.ics` with `METHOD:CANCEL` or `METHOD:REQUEST` as appropriate |

A new booking also lands as a message in the owner's inbox, so unread badges and push notifications cover it.

## Cancel and reschedule (manage links)

- The manage link carries a signed token: an HMAC over the booking ID plus expiry, keyed by the instance secret. The visitor's link is in the confirmation and reminder emails.
- `/book/manage/[signedToken]` shows the booking with two actions:
  - **Cancel** — two-step confirm on the same button. The slot is freed immediately and both parties are emailed.
  - **Reschedule** — re-enters the slot picker for the same event type, with the current booking shown as a banner. On success the old booking is marked `rescheduled`, a new booking is created, and both parties are emailed.
- An expired or invalid token does not expose booking details. Ask the staff member to send a fresh link.

Booking statuses: `confirmed`, `cancelled`, `rescheduled`, `no_show`. V1 bookings are auto-confirmed; there is no approval mode.

## Owner side

- **Calendar**: bookings appear as events, coloured per event type. Clicking an event opens a popover with visitor details and actions: cancel (emails the visitor), mark no-show, copy manage link.
- **Bookings list**: upcoming / past / cancelled filters. Status changes are optimistic with an undo toast.
- **Booking links page**: per event type — public URL, QR code (generated in the browser), copy button, enable/disable, preview.
- **Stats**: booking counts per staff member and event type in the admin overview; a staff member sees only their own counts.

## Timezones — summary

| Thing | Timezone |
|---|---|
| Stored booking start/end | UTC |
| Availability rules | Host (staff) schedule timezone |
| Public slot grid and confirmation | Visitor's timezone, detected in the browser |
| Owner calendar | Host timezone |
| Reminder timing | Computed from the UTC start time |

If a visitor's browser timezone is wrong, their displayed times will be wrong by that offset. The confirmation email states both the visitor and host timezones so a mismatch is visible to both parties.
