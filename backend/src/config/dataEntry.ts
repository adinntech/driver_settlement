/**
 * DATA ENTRY MODE: while on, historical records can be typed in with any past, present or future date.
 * Only "relative to today / approval date" and "inside the campaign period" rules are lifted; date formats, ordering
 * (end on or after start), Sunday Halt, duration limits and every non-date rule stay.
 * PRODUCTION MODE: set `enabled` to false here AND in frontend/src/utils/dataEntry.ts.
 */
export const dataEntry = { enabled: true };
