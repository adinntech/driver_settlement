/* eslint-disable @typescript-eslint/no-explicit-any */
import { CampaignHalt } from "../models/CampaignHalt.js";
import { AppError } from "../utils/AppError.js";

/**
 * Halt ranges used by salary days (driverPeriods) and payment checks. No dependency on the settlement or allotment services.
 * A halted day is a day the campaign did not run: haltDate .. resumeDate - 1 (an open halt runs to the end of time).
 * It is EXCLUDED from salary unless the same driver resumed and the salary decision was "include".
 */
export interface DateRange { from: string; to: string }
export const OPEN_END = "9999-12-31";
const DAY = 86_400_000;
const at = (d: string) => Date.parse(`${d}T00:00:00Z`);
export const addDay = (d: string, n: number) => new Date(at(d) + n * DAY).toISOString().slice(0, 10);

export const haltRange = (h: any): DateRange => ({ from: h.haltDate, to: h.status === "HALTED" ? OPEN_END : addDay(h.resumeDate, -1) });
/** Salary is not earned on these days. */
export const salaryExcluded = (h: any) => h.status === "HALTED" || h.salaryIncluded !== true;

export async function excludedHaltRanges(trackingVehicle: string): Promise<DateRange[]> {
  const rows: any[] = await CampaignHalt.find({ trackingVehicle }).sort({ haltDate: 1 }).lean();
  return rows.filter(salaryExcluded).map(haltRange).filter((r) => r.to >= r.from);
}

export function subtractRanges(ranges: DateRange[], cut: DateRange[]): DateRange[] {
  let out = ranges;
  for (const c of cut) {
    const next: DateRange[] = [];
    for (const r of out) {
      if (c.to < r.from || c.from > r.to) { next.push(r); continue; }
      if (c.from > r.from) next.push({ from: r.from, to: addDay(c.from, -1) });
      if (c.to < r.to) next.push({ from: addDay(c.to, 1), to: r.to });
    }
    out = next;
  }
  return out;
}

/** Payments: no entry may cover halted days; no Final Settlement while the campaign is halted. */
export async function assertHaltRules(trackingVehicle: string, category: "DAILY" | "FINAL", from: string, to: string): Promise<void> {
  if (category === "FINAL") {
    if (await CampaignHalt.exists({ trackingVehicle, status: "HALTED" })) throw new AppError("This campaign is halted: resume it before a final settlement is entered", 409);
    return;
  }
  const hit = (await excludedHaltRanges(trackingVehicle)).find((r) => from <= r.to && to >= r.from);
  if (hit) throw new AppError(`The payment period overlaps the halted days (${hit.from} to ${hit.to === OPEN_END ? "resume" : hit.to}); no payment accrues while the campaign is halted`, 409);
}
