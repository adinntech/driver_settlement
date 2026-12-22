/**
 * Calendar dates are plain "YYYY-MM-DD" strings in the business timezone (IST). They are compared as strings and never
 * passed through `new Date(ymd)` + local getters, which is what shifts dates by one day in other timezones.
 */
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const IST_OFFSET_MS = 5.5 * 3600_000;

/** A real calendar date in YYYY-MM-DD form (rejects 2026-02-31, 2026-13-01). */
export function isYmd(value: unknown): value is string {
  if (typeof value !== "string" || !YMD.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  if (month < 1 || month > 12 || day < 1) return false;
  return new Date(Date.UTC(year, month - 1, day)).getUTCDate() === day;
}

/** Today in India as YYYY-MM-DD, independent of the server's timezone. */
export function todayIst(now = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** The IST calendar date of an instant (e.g. "2026-03-31T18:30:00.000Z" -> "2026-04-01"). Plain YMD strings pass through. */
export function istDateOf(value: unknown): string | null {
  if (isYmd(value)) return value;
  if (typeof value !== "string" && !(value instanceof Date)) return null;
  const t = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isNaN(t) ? null : new Date(t + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function inYmdRange(value: string, from: string, to: string): boolean {
  return value >= from && value <= to;
}

export function addDaysYmd(ymd: string, days: number): string {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** "2027-01-05" -> "05-01-2027" (the user-facing format). Anything that is not a plain YYYY-MM-DD is returned as it is. */
export function dmy(ymd: string | null | undefined): string {
  return typeof ymd === "string" && YMD.test(ymd) ? `${ymd.slice(8, 10)}-${ymd.slice(5, 7)}-${ymd.slice(0, 4)}` : ymd ?? "";
}

/**
 * A date typed or pasted by a user -> "YYYY-MM-DD", or null when it is not a real date. DD-MM-YYYY is the format (day first, so
 * 05-01-2027 is 5 January); the unambiguous YYYY-MM-DD is also accepted. Other layouts (05/01/2027, 1/5/27, month names) are refused
 * so a day and a month can never be swapped silently.
 */
export function parseUserDate(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const t = text.trim();
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(t);
  const ymd = m ? `${m[3]}-${m[2]}-${m[1]}` : t;
  return isYmd(ymd) ? ymd : null;
}
