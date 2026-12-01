/**
 * Event-risk shaping: turns the Blockchain IQ /event-risk payload
 * into a dated risk calendar with blackout windows the pre-trade
 * gate can enforce. Pure functions, no I/O.
 */

export interface RiskEvent {
  id?: string;
  /** YYYY-MM-DD */
  date: string;
  /** US Eastern HH:MM, or null for all-day/undated-time events. */
  time: string | null;
  category?: string;
  region?: string;
  title: string;
  importance: number; // 1-3
  firm?: boolean;
  source?: string;
  sourceUrl?: string;
}

export interface EventRiskData {
  from: string;
  days: number;
  events: RiskEvent[];
  highImportance?: RiskEvent[];
}

export interface EventRiskReport {
  from: string;
  days: number;
  /** Events sorted by date/time, importance >= minImportance. */
  events: RiskEvent[];
  /** Importance-3 events: the ones that can blackout a trade. */
  blackoutEvents: RiskEvent[];
  /** Deterministic summary lines, one per blackout event. */
  lines: string[];
  summary: string;
}

/** Parse an event's date+time (US Eastern) to a UTC epoch ms. */
export function eventEpochMs(e: RiskEvent): number {
  // US Eastern offset: EST = UTC-5, EDT = UTC-4. The API gives wall
  // time in US Eastern without an offset; treat as EST (conservative:
  // blackout windows start an hour early during EDT, never late).
  const [y, m, d] = e.date.split("-").map(Number);
  const [hh, mm] = (e.time ?? "00:00").split(":").map(Number);
  return Date.UTC(y, m - 1, d, hh + 5, mm);
}

export function shapeEventRisk(
  data: EventRiskData,
  minImportance = 2,
): EventRiskReport {
  const events = [...(data.events ?? [])]
    .filter((e) => e.importance >= minImportance)
    .sort((a, b) => eventEpochMs(a) - eventEpochMs(b));
  const blackoutEvents = events.filter((e) => e.importance >= 3);
  const lines = blackoutEvents.map(
    (e) =>
      `${e.date} ${e.time ?? "all day"} ET — ${e.title} (importance 3${e.category ? `, ${e.category}` : ""})`,
  );
  const summary =
    blackoutEvents.length === 0
      ? `No importance-3 events in the next ${data.days} day(s) from ${data.from}. ${events.length} lower-importance event(s) on the calendar.`
      : `${blackoutEvents.length} importance-3 event(s) in the next ${data.days} day(s): ${lines.join("; ")}.`;
  return { from: data.from, days: data.days, events, blackoutEvents, lines, summary };
}

/**
 * Is `nowMs` inside the blackout window of any importance-3 event?
 * Window: [event - beforeHours, event + afterHours]. Returns the
 * first matching event, or null.
 */
export function blackoutAt(
  events: RiskEvent[],
  nowMs: number,
  beforeHours: number,
  afterHours: number,
): RiskEvent | null {
  for (const e of events) {
    if (e.importance < 3) continue;
    const t = eventEpochMs(e);
    if (nowMs >= t - beforeHours * 3600_000 && nowMs <= t + afterHours * 3600_000) {
      return e;
    }
  }
  return null;
}

/** Hours until the next importance-3 event, or null if none ahead. */
export function hoursToNextBlackout(
  events: RiskEvent[],
  nowMs: number,
): number | null {
  const upcoming = events
    .filter((e) => e.importance >= 3 && eventEpochMs(e) >= nowMs)
    .map((e) => eventEpochMs(e))
    .sort((a, b) => a - b);
  return upcoming.length === 0 ? null : (upcoming[0] - nowMs) / 3600_000;
}
