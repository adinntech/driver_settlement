import { dataEntry } from "../config/dataEntry.js";
import { AppError } from "./AppError.js";
import { isYmd } from "./dates.js";

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * The business date & time of a workflow action (body `eventDate` YYYY-MM-DD + `eventTime` HH:mm, IST). It is stored beside
 * the system timestamps, never instead of them.
 * DATA ENTRY MODE: required, server time is never substituted. PRODUCTION MODE: ignored (undefined), the system time applies.
 */
export function businessAt(input: unknown, label: string): Date | undefined {
  if (!dataEntry.enabled) return undefined;
  const b = (input && typeof input === "object" ? input : {}) as { eventDate?: unknown; eventTime?: unknown };
  if (!b.eventDate || !b.eventTime) throw new AppError(`${label} date and time are required`, 400);
  if (!isYmd(b.eventDate) || typeof b.eventTime !== "string" || !HM.test(b.eventTime)) throw new AppError(`${label} date and time are invalid`, 400);
  return new Date(`${b.eventDate}T${b.eventTime}:00+05:30`);
}

/** Mongo filter: `range` applied to the business date, or to the system timestamp where no business date is saved. */
export const businessRange = (on: string, system: string, range: Record<string, unknown>) => ({ $or: [{ [on]: range }, { [on]: null, [system]: range }] });
