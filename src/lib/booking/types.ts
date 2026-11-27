/**
 * Booking domain types.
 *
 * All instants are UTC epoch milliseconds. Durations and wall-clock
 * windows are plain minutes so they can be stored in D1 without any
 * date library at the persistence layer.
 */

/** Weekly availability window, expressed in host-local wall time. */
export interface AvailabilityRule {
  /** 0 = Sunday … 6 = Saturday (matches `Date#getUTCDay` for a calendar date). */
  weekday: number;
  /** Minutes after host-local midnight, inclusive. */
  startMin: number;
  /** Minutes after host-local midnight, exclusive. */
  endMin: number;
}

/** Per-date replacement for the weekly rules. */
export interface AvailabilityOverride {
  /** Host-local calendar date, `yyyy-mm-dd`. */
  date: string;
  kind: "off" | "custom";
  /** Required when `kind === "custom"`: minutes after host-local midnight. */
  startMin?: number;
  /** Required when `kind === "custom"`: minutes after host-local midnight. */
  endMin?: number;
}

export interface EventTypeConfig {
  durationMin: number;
  bufferBeforeMin: number;
  bufferAfterMin: number;
  minNoticeHours: number;
  /** Maximum confirmed bookings (and therefore slots) per host-local day. `<= 0` means unlimited. */
  maxPerDay: number;
}

export interface ExistingBooking {
  startAt: number;
  endAt: number;
  /** Only `confirmed` bookings block slots. */
  status: string;
}

export interface Slot {
  startAt: number;
  endAt: number;
}

export interface GenerateSlotsInput {
  rules: AvailabilityRule[];
  overrides: AvailabilityOverride[];
  bookings: ExistingBooking[];
  event: EventTypeConfig;
  /** Any instant inside the requested week; the window starts on its host-local date. */
  weekStartUtcMs: number;
  /** IANA timezone of the host, e.g. `America/New_York`. */
  hostTimeZone: string;
  nowMs: number;
}
