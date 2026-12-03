/**
 * DATA ENTRY MODE: while on, historical records can be typed in with any past, present or future date.
 * Only "relative to today / approval date" and "inside the campaign period" rules are lifted; date formats, ordering
 * (end on or after start), Sunday Halt, duration limits and every non-date rule stay.
 * PRODUCTION MODE: set `enabled` to false here AND in backend/src/config/dataEntry.ts.
 */
export const dataEntry = { enabled: true };

/** A campaign-period bound for a date rule or calendar: dropped while data entry mode is on. */
export const campaignBound = <T>(bound: T): T | undefined => (dataEntry.enabled ? undefined : bound);
