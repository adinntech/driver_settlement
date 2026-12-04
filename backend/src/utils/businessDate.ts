import { dataEntry } from "../config/dataEntry.js";
import { AppError } from "./AppError.js";
import { isYmd } from "./dates.js";

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The business date / time field pairs of the API. In data entry mode only the date is typed. */
const TIME_PAIRS = [
  ["eventDate", "eventTime"], ["allottedDate", "allottedTime"], ["expectedReleaseDate", "expectedReleaseTime"], ["nextAvailableDate", "nextAvailableTime"],
  ["availableFromDate", "availableFromTime"], ["reportedDate", "reportedTime"], ["expectedRepairDate", "expectedRepairTime"],
] as const;

/**
 * DATA ENTRY MODE: gives every typed business date that has no time the current IST time, taken now (when the request is
 * saved). A missing date is never filled, and a time that is already there (a saved record being edited) is kept.
 * PRODUCTION MODE: does nothing.
 */
export function fillCurrentTimes(input: unknown, now = new Date()): void {
  if (!dataEntry.enabled) return;
  const blankTime = (v: unknown) => v === undefined || v === null || v === "";
  const time = new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(11, 16); // IST HH:mm
  const walk = (o: unknown): void => {
    if (!o || typeof o !== "object") return;
    const r = o as Record<string, unknown>;
    for (const [d, t] of TIME_PAIRS) if (typeof r[d] === "string" && r[d] && blankTime(r[t])) r[t] = time;
    Object.values(r).forEach(walk);
  };
  walk(input);
}

/**
 * The business date & time of a workflow action (body `eventDate` YYYY-MM-DD + `eventTime` HH:mm, IST). It is stored beside
 * the system timestamps, never instead of them.
 * DATA ENTRY MODE: the date is required (never substituted); a blank time becomes the current IST time. PRODUCTION MODE: ignored (undefined), the system time applies.
 */
export function businessAt(input: unknown, label: string): Date | undefined {
  if (!dataEntry.enabled) return undefined;
  fillCurrentTimes(input);
  const b = (input && typeof input === "object" ? input : {}) as { eventDate?: unknown; eventTime?: unknown };
  if (!b.eventDate || !b.eventTime) throw new AppError(`${label} date and time are required`, 400);
  if (!isYmd(b.eventDate) || typeof b.eventTime !== "string" || !HM.test(b.eventTime)) throw new AppError(`${label} date and time are invalid`, 400);
  return new Date(`${b.eventDate}T${b.eventTime}:00+05:30`);
}

/** Mongo filter: `range` applied to the business date, or to the system timestamp where no business date is saved. */
export const businessRange = (on: string, system: string, range: Record<string, unknown>) => ({ $or: [{ [on]: range }, { [on]: null, [system]: range }] });
