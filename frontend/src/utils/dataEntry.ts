/**
 * DATA ENTRY MODE: while on, historical records can be typed in with any past, present or future date.
 * Only "relative to today / approval date" and "inside the campaign period" rules are lifted; date formats, ordering
 * (end on or after start), Sunday Halt, duration limits and every non-date rule stay.
 * PRODUCTION MODE: set `enabled` to false here AND in backend/src/config/dataEntry.ts.
 */
export const dataEntry = { enabled: true };

/** A date / time the app would prefill from the clock: blank while data entry mode is on. */
export const autoDate = (value: string): string => (dataEntry.enabled ? "" : value);

/** A campaign-period bound for a date rule or calendar: dropped while data entry mode is on. */
export const campaignBound = <T>(bound: T): T | undefined => (dataEntry.enabled ? undefined : bound);

/** The business date / time field pairs of the API. In data entry mode only the date is typed. */
const TIME_PAIRS = [
  ["eventDate", "eventTime"], ["allottedDate", "allottedTime"], ["expectedReleaseDate", "expectedReleaseTime"], ["nextAvailableDate", "nextAvailableTime"],
  ["availableFromDate", "availableFromTime"], ["reportedDate", "reportedTime"], ["expectedRepairDate", "expectedRepairTime"],
] as const;

/**
 * DATA ENTRY MODE: a copy of a form in which every chosen date without a time carries the current IST time, for the
 * on-screen checks (the form itself keeps the time blank, and the server attaches it when saving). Production: unchanged.
 */
export function withCurrentTimes<V>(value: V, now = new Date()): V {
  if (!dataEntry.enabled) return value;
  const blankTime = (v: unknown) => v === undefined || v === null || v === "";
  const time = new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(11, 16); // IST HH:mm
  const walk = (o: unknown): void => {
    if (!o || typeof o !== "object") return;
    const r = o as Record<string, unknown>;
    for (const [d, t] of TIME_PAIRS) if (typeof r[d] === "string" && r[d] && blankTime(r[t])) r[t] = time;
    Object.values(r).forEach(walk);
  };
  const copy = structuredClone(value);
  walk(copy);
  return copy;
}
