/* eslint-disable @typescript-eslint/no-explicit-any */
import { countDays } from "./days.js";
import { isYmd } from "./dates.js";

/**
 * The campaign end of ONE project vehicle. The project's own dates stay as RSOP entered them (its vehicles share them); an approved
 * Campaign Extend or Vehicle Delay saves the new end date on the tracking vehicle (`extendedTo`), which then replaces the project's.
 */
export const projectEnd = (project: any): string | null => {
  const d = project?.details ?? {};
  return (project?.projectType === "ROADSHOW" ? d.endDate : d.toDate) ?? null;
};

const nextDay = (ymd: string, n = 1) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The project as this vehicle runs it: end date and number of days (so the KM allowance too) include the extension. Reads only. */
export function withExtension<T>(project: T, tv: { extendedTo?: string | null } | null | undefined): T {
  const p: any = project;
  const to = tv?.extendedTo;
  const end = projectEnd(p);
  if (!p || !isYmd(to) || !isYmd(end) || to <= end) return project;
  const road = p.projectType === "ROADSHOW";
  const days = road ? "numberOfDays" : "totalDaysOfWork";
  const base = Number(p.details[days]);
  const added = countDays(nextDay(end), to, road && p.details.sundayHalt === "YES");
  return { ...p, details: { ...p.details, [road ? "endDate" : "toDate"]: to, ...(base > 0 ? { [days]: base + added } : {}) } };
}

/** Aggregation: the same end date from a looked-up tracking vehicle (`tv`) and project (`proj`). */
export const CAMPAIGN_END_EXPR = { $ifNull: ["$tv.extendedTo", { $cond: [{ $eq: ["$proj.projectType", "ROADSHOW"] }, "$proj.details.endDate", "$proj.details.toDate"] }] };

/** Working hours are 9:30 AM to 7:00 PM IST; the buffer always fits in one day. Working day behind the buffer RBP has to click Complete or Extend after the end date. Sundays are not working days. */
export const WORK_DAY_START = "09:30";
export const COMPLETION_BUFFER_HOURS = 3;
/** IST "YYYY-MM-DDTHH:mm" at which a campaign that ended on `end` completes by itself: 3 working hours into the next working day. */
export function autoCompleteAt(end: string): string {
  let day = nextDay(end);
  if (new Date(`${day}T00:00:00Z`).getUTCDay() === 0) day = nextDay(day);
  return new Date(Date.parse(`${day}T${WORK_DAY_START}:00Z`) + COMPLETION_BUFFER_HOURS * 3_600_000).toISOString().slice(0, 16);
}
