/* eslint-disable @typescript-eslint/no-explicit-any */
import { AllotmentEvent, VehicleAllotment } from "../models/VehicleAllotment.js";
import { excludedHaltRanges, subtractRanges } from "./campaignHalt.core.js";

/**
 * Which days of the campaign each driver of a project vehicle worked, read from the append-only DRIVER_CHANGED events (nothing is
 * stored). On the day of a change the day belongs to the previous driver when they completed it (`completedDay`, the default for
 * changes recorded before the question existed), otherwise to the replacement. A change of a Historical allotment without the answer
 * is a correction of a past record, not a split of the campaign; neither is a change made before the vehicle ever went On Road
 * (`beforeDelivery`): that driver never worked, and the driver who starts has the whole campaign.
 */
export interface DateRange { from: string; to: string }
export interface DriverPeriod { ranges: DateRange[]; from: string | null; to: string | null; days: number; weekdays: number; sundays: number }

const DAY = 86_400_000;
const at = (d: string) => Date.parse(`${d}T00:00:00Z`);
const add = (d: string, n: number) => new Date(at(d) + n * DAY).toISOString().slice(0, 10);
const istDay = (d: Date | string) => new Date(new Date(d).getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
const YMD = /^\d{4}-\d{2}-\d{2}$/;

export const splitsCampaign = (e: any) => !e.details?.beforeDelivery && (!e.details?.historical || typeof e.details.completedDay === "boolean");

export function splitPeriods(events: any[], from: string, to: string): Map<string, DateRange[]> {
  const out = new Map<string, DateRange[]>();
  const give = (driver: string, a: string, b: string) => {
    if (b < a) return;
    const list = out.get(driver) ?? [];
    const last = list[list.length - 1];
    if (last && add(last.to, 1) === a) last.to = b;
    else list.push({ from: a, to: b });
    out.set(driver, list);
  };
  let owner = String(events[0]?.details?.from?.driverId ?? "");
  let cursor = from;
  for (const e of events) {
    const day = istDay(e.details?.changedAt ?? e.createdAt);
    let end = e.details?.completedDay === false ? add(day, -1) : day;
    if (end > to) end = to;
    if (end >= cursor) {
      give(owner, cursor, end);
      cursor = add(end, 1);
    }
    owner = String(e.details?.to?.driverId ?? "");
  }
  give(owner, cursor, to);
  return out;
}

export function summarise(ranges: DateRange[], sundayHalt: boolean): DriverPeriod {
  let calendar = 0, sundays = 0;
  for (const r of ranges)
    for (let t = at(r.from); t <= at(r.to); t += DAY) {
      calendar++;
      if (new Date(t).getUTCDay() === 0) sundays++;
    }
  const paidSundays = sundayHalt ? 0 : sundays;
  return { ranges, from: ranges[0]?.from ?? null, to: ranges[ranges.length - 1]?.to ?? null, days: calendar - sundays + paidSundays, weekdays: calendar - sundays, sundays: paidSundays };
}

/** The ranges clipped to [from, to]. */
export const clipRanges = (ranges: DateRange[], from: string, to: string): DateRange[] =>
  ranges.map((r) => ({ from: r.from > from ? r.from : from, to: r.to < to ? r.to : to })).filter((r) => r.from <= r.to);

/** The driver changes of one project vehicle (all its allotments), oldest first. */
export async function changesOf(trackingVehicle: string): Promise<any[]> {
  const ids = await VehicleAllotment.find({ trackingVehicle }).distinct("_id");
  if (!ids.length) return [];
  const events: any[] = await AllotmentEvent.find({ allotment: { $in: ids }, action: "DRIVER_CHANGED" }).sort({ createdAt: 1, _id: 1 }).lean();
  return events.filter(splitsCampaign);
}

/** The period of one driver on one project vehicle. Null = no driver change concerns this driver here: the whole campaign, as always. */
export async function driverPeriod(trackingVehicle: string, driver: string, camp: { fromDate?: string | null; toDate?: string | null; sundayHalt?: boolean }): Promise<DriverPeriod | null> {
  const { fromDate, toDate } = camp;
  if (!fromDate || !toDate || !YMD.test(fromDate) || !YMD.test(toDate)) return null;
  const events = await changesOf(trackingVehicle);
  // halted days (Campaign Halt & Resume) are not worked days: they leave every driver's ranges, unless the same driver resumed with salary included
  const halts = await excludedHaltRanges(trackingVehicle);
  if (events.length ? !events.some((e) => String(e.details?.from?.driverId) === driver || String(e.details?.to?.driverId) === driver) : !halts.length) return null;
  const own = events.length ? splitPeriods(events, fromDate, toDate).get(driver) ?? [] : [{ from: fromDate, to: toDate }];
  return summarise(halts.length ? subtractRanges(own, halts) : own, !!camp.sundayHalt);
}
