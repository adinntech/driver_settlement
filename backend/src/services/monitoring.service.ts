/* eslint-disable @typescript-eslint/no-explicit-any */
import { withExtension } from "../utils/campaignEnd.js";
import { TrackingVehicle } from "../models/TrackingVehicle.js";
import { Driver } from "../models/Driver.js";
import { RsaPayment } from "../models/RsaPayment.js";
import { SettlementPayment } from "../models/SettlementPayment.js";
import { TrackingProject } from "../models/TrackingProject.js";
import { Vehicle } from "../models/Vehicle.js";
import { AllotmentEvent, VehicleAllotment } from "../models/VehicleAllotment.js";
import { AppError } from "../utils/AppError.js";
import { isYmd } from "../utils/dates.js";
import { driverFilter } from "./driver.service.js";

/**
 * RSA Monitoring: a read-only view over existing drivers, allotments and settlement payments. Nothing is written and no payment
 * figure is recalculated: amounts and statuses are the saved ones.
 *  - A timeline entry is one driver on one project vehicle (so a replaced vehicle does not repeat the campaign).
 *  - The date range selects entries by the campaign's own start / end dates (overlap).
 *  - Outstanding = settlement payments still unpaid: PENDING or APPROVED with an amount above zero. REJECTED, COMPLETED, deductions,
 *    claims and suspense are never outstanding. RSA payment entries carry no paid state, so they are not counted either.
 */
export interface MonitoringQuery { q?: string; vehicle?: string; from?: string; to?: string; page?: number; limit?: number }

const OUTSTANDING = ["PENDING", "APPROVED"];
const validId = (id: unknown): id is string => typeof id === "string" && /^[a-f0-9]{24}$/i.test(id);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const str = (v: unknown) => (v ? String(v) : "");
const istDay = (v: unknown): string | null => (v ? new Date(new Date(v as string).getTime() + 5.5 * 3600_000).toISOString().slice(0, 10) : null);
const money = (rows: { amount: number }[]) => rows.reduce((s, r) => s + Math.round(r.amount * 100), 0) / 100;

function filtersOf(q: MonitoringQuery) {
  for (const [label, v] of [["From date", q.from], ["To date", q.to]] as const) if (v && !isYmd(v)) throw new AppError(`${label} must be a valid date`, 400);
  if (q.from && q.to && q.from > q.to) throw new AppError("From date cannot be after To date", 400);
  if (q.vehicle && !validId(q.vehicle)) throw new AppError("Invalid vehicle id", 400);
  return { from: q.from || null, to: q.to || null, vehicle: q.vehicle || null };
}
type Filters = ReturnType<typeof filtersOf>;

/** [start, end] overlaps the selected range; an unknown side is open. An entry with no dates at all matches only without a range. */
const overlaps = (start: string | null, end: string | null, f: Filters) => {
  if (!f.from && !f.to) return true;
  if (!start && !end) return false;
  return (!f.from || !end || end >= f.from) && (!f.to || !start || start <= f.to);
};

const campaignDates = (project: any, tv?: any) => {
  const proj = withExtension(project, tv);
  const road = proj?.projectType === "ROADSHOW";
  return { start: ((road ? proj?.details?.startDate : proj?.details?.fromDate) as string) || null, end: ((road ? proj?.details?.endDate : proj?.details?.toDate) as string) || null };
};
const campaignStatus = (start: string | null, end: string | null, today = istDay(new Date())!) =>
  !start && !end ? "UNKNOWN" : start && start > today ? "UPCOMING" : end && end < today ? "ENDED" : "ONGOING";

const paymentView = (p: any) => ({
  _id: String(p._id), paymentNumber: p.paymentNumber, category: p.category, status: p.status, amount: p.amount, fromDate: p.fromDate, toDate: p.toDate,
  projectType: p.projectType ?? null, vehicleNo: p.vehicleNo ?? null, submittedDate: istDay(p.submittedOn ?? p.submittedAt), approvedDate: p.status === "REJECTED" ? null : istDay(p.reviewedOn ?? p.reviewedAt),
  paymentDate: p.completion?.paymentDate ?? null,
});
const PAYMENT_FIELDS = "paymentNumber category status amount fromDate toDate vehicle vehicleNo driver allotment trackingVehicle project trackupNumber pifNumber jsNumber clientName projectType submittedAt submittedOn reviewedAt reviewedOn completion.paymentDate";

/**
 * Every (driver, project vehicle) a driver has worked on. A driver is linked to an allotment by the allotment itself (current / last
 * driver), by its immutable events (earlier drivers) or by a payment raised for them on it.
 */
async function assignmentsOf(driverIds: string[] | null) {
  const eventFilter: any = { action: { $in: ["DRIVER_ASSIGNED", "DRIVER_CHANGED", "DRIVER_RELEASED"] } };
  if (driverIds) eventFilter.$or = ["details.driverId", "details.from.driverId", "details.to.driverId"].map((k) => ({ [k]: { $in: driverIds } }));
  const byDriver = driverIds ? { driver: { $in: driverIds } } : { driver: { $ne: null } };
  const [events, payments, entries]: any[] = await Promise.all([
    AllotmentEvent.find(eventFilter).sort({ createdAt: 1, _id: 1 }).lean(),
    SettlementPayment.find(byDriver).select(PAYMENT_FIELDS).sort({ fromDate: 1, submittedAt: 1 }).lean(),
    RsaPayment.find(byDriver).select("driver allotment").lean(),
  ]);
  const wanted = driverIds ? new Set(driverIds) : null;
  const links = new Map<string, { driver: string; allotment: string; starts: string[]; ends: string[] }>();
  const link = (driver: unknown, allotment: unknown) => {
    if (!driver || !allotment || (wanted && !wanted.has(String(driver)))) return null;
    const key = `${driver}:${allotment}`;
    let l = links.get(key);
    if (!l) links.set(key, (l = { driver: String(driver), allotment: String(allotment), starts: [], ends: [] }));
    return l;
  };
  const push = (list: string[] | undefined, v: unknown) => {
    const day = istDay(v);
    if (day) list?.push(day);
  };
  for (const e of events) {
    const d = e.details ?? {};
    if (e.action === "DRIVER_ASSIGNED") push(link(d.driverId, e.allotment)?.starts, d.assignedAt ?? e.createdAt);
    else if (e.action === "DRIVER_RELEASED") push(link(d.driverId, e.allotment)?.ends, d.releasedAt ?? e.createdAt);
    else {
      push(link(d.from?.driverId, e.allotment)?.ends, d.changedAt ?? e.createdAt);
      push(link(d.to?.driverId, e.allotment)?.starts, d.changedAt ?? e.createdAt);
    }
  }
  for (const p of [...payments, ...entries]) link(p.driver, p.allotment);
  const linked = [...new Set([...links.values()].map((l) => l.allotment))];
  const allotments: any[] = await VehicleAllotment.find({ $or: [byDriver, { _id: { $in: linked } }] }).lean();
  for (const a of allotments) link(a.driver, a._id);
  const allot = new Map(allotments.map((a) => [String(a._id), a]));
  // a replaced vehicle's row ends when its replacement began: that date (changedAt) is stored on the replacement row
  const replacements: any[] = await VehicleAllotment.find({ _id: { $in: allotments.map((a) => a.replacedBy).filter(Boolean) } }).select("changedAt allottedAt").lean();
  const replacedAt = new Map(replacements.map((r) => [String(r._id), r.changedAt ?? r.allottedAt]));
  const projects: any[] = await TrackingProject.find({ _id: { $in: allotments.map((a) => a.project) } }).lean();
  const proj = new Map(projects.map((p) => [String(p._id), p]));
  const extended = new Map((await TrackingVehicle.find({ _id: { $in: allotments.map((a) => a.trackingVehicle) }, extendedTo: { $type: "string" } }).select("extendedTo").lean()).map((t: any) => [String(t._id), t]));

  const out = new Map<string, any>();
  for (const l of links.values()) {
    const a = allot.get(l.allotment);
    if (!a || !proj.has(str(a.project))) continue; // deleted / switched-off projects stay hidden
    const p = proj.get(str(a.project));
    const current = str(a.driver) === l.driver;
    const holds = a.status === "ACTIVE" && str(a.activeDriver) === l.driver;
    const since = [...l.starts].sort()[0] ?? istDay((current ? a.driverAssignedAt : null) ?? a.allottedAt);
    // a carried-over driver is on the replacement vehicle only from the replacement (a corrected historical record is not a replacement)
    const began = a.previousAllotment ? istDay(a.changedAt) : null;
    const assignedFrom = began && (!since || since < began) ? began : since;
    const assignedTo = holds ? null : ([...l.ends].sort().at(-1) ?? istDay((current ? a.driverReleasedAt : null) ?? a.releasedAt ?? replacedAt.get(str(a.replacedBy))));
    const key = `${l.driver}:${a.trackingVehicle}`;
    let e = out.get(key);
    if (!e) {
      const { start, end } = campaignDates(p, extended.get(str(a.trackingVehicle)));
      out.set(key, (e = {
        driver: l.driver, trackingVehicle: String(a.trackingVehicle), projectName: a.projectName || p.details?.projectName || null, clientName: a.clientName ?? p.clientName ?? null,
        projectType: a.projectType ?? p.projectType ?? null, trackupNumber: a.trackupNumber ?? null, pifNumber: a.pifNumber ?? null, jsNumber: null,
        startDate: start, endDate: end, campaignStatus: campaignStatus(start, end), vehicles: [], payments: [],
      }));
    }
    e.vehicles.push({ allotment: String(a._id), vehicle: String(a.vehicle), vehicleNo: a.vehicleNo ?? null, assignedFrom, assignedTo, allotmentStatus: a.status, current: holds, allottedAt: a.allottedAt });
  }
  for (const p of payments) {
    const e = out.get(`${p.driver}:${p.trackingVehicle}`);
    if (!e) continue;
    e.jsNumber ??= p.jsNumber ?? null;
    e.payments.push(paymentView(p));
  }
  for (const e of out.values()) {
    e.vehicles.sort((x: any, y: any) => str(x.assignedFrom).localeCompare(str(y.assignedFrom)) || new Date(x.allottedAt).getTime() - new Date(y.allottedAt).getTime());
    for (const v of e.vehicles) delete v.allottedAt; // only needed for the ordering above
  }
  const entriesOut = [...out.values()].sort((x, y) =>
    str(x.startDate ?? x.vehicles[0].assignedFrom).localeCompare(str(y.startDate ?? y.vehicles[0].assignedFrom)) || str(x.pifNumber).localeCompare(str(y.pifNumber)));
  return { entries: entriesOut, payments: payments as any[], allot, proj };
}

const matches = (e: any, f: Filters) => overlaps(e.startDate, e.endDate, f) && (!f.vehicle || e.vehicles.some((v: any) => v.vehicle === f.vehicle));

/** The vehicle held now, otherwise the one worked most recently. */
function vehicleNow(driver: any, entries: any[]) {
  const av = driver.availability;
  if (av?.status === "IN_USE" && av.project?.vehicleNo) return { vehicleNo: av.project.vehicleNo as string, current: true };
  const all = entries.flatMap((e) => e.vehicles);
  const held = all.find((v) => v.current);
  const last = held ?? [...all].sort((a, b) => str(a.assignedFrom).localeCompare(str(b.assignedFrom))).at(-1);
  return last?.vehicleNo ? { vehicleNo: last.vehicleNo as string, current: !!held } : null;
}

const driverView = (d: any, entries: any[]) => ({
  _id: String(d._id), driverNumber: d.driverNumber || null, oldDriverCode: d.oldDriverCode || null, driverName: d.driverName, mobileNumber: d.mobileNumber || null, driverType: d.driverType ?? null,
  availabilityStatus: d.availability?.status ?? null, vehicle: vehicleNow(d, entries),
  bank: { accountName: d.accountName ?? null, accountNumber: d.accountNumber ?? null, bankName: d.bankName ?? null, ifscCode: d.ifscCode ?? null },
});

/** Driver master list. With a date range or vehicle selected, only drivers who have a matching campaign. */
export async function monitoringDrivers(q: MonitoringQuery) {
  const f = filtersOf(q);
  const limit = Math.min(Math.max(q.limit ?? 25, 1), 100);
  const page = Math.max(q.page ?? 1, 1);
  const and: any[] = [driverFilter({ q: q.q })];
  if (f.from || f.to || f.vehicle) {
    const { entries } = await assignmentsOf(null);
    and.push({ _id: { $in: [...new Set(entries.filter((e) => matches(e, f)).map((e) => e.driver))] } });
  }
  const filter = { $and: and };
  const [drivers, total]: any[] = await Promise.all([
    Driver.find(filter).sort({ driverName: 1, _id: 1 }).skip((page - 1) * limit).limit(limit).lean(),
    Driver.countDocuments(filter),
  ]);
  const { entries } = drivers.length ? await assignmentsOf(drivers.map((d: any) => String(d._id))) : { entries: [] as any[] };
  return { items: drivers.map((d: any) => driverView(d, entries.filter((e) => e.driver === String(d._id)))), total, page, limit };
}

/** The one classification of "outstanding", used by the driver screen and by the Excel export: unpaid settlement payments. */
function outstandingRecords(payments: any[], allot: Map<string, any>, proj: Map<string, any>, f: Filters) {
  return payments
    .filter((p) => OUTSTANDING.includes(p.status) && p.amount > 0)
    .map((p) => {
      const a = allot.get(str(p.allotment));
      const v = paymentView(p);
      return {
        ...v, projectName: a?.projectName || proj.get(str(p.project))?.details?.projectName || null, clientName: p.clientName ?? null,
        outstandingAmount: p.amount, paidAmount: 0, remainingAmount: p.amount, // a payment is completed in full or not at all
        inFilters: overlaps(p.fromDate, p.toDate, f) && (!f.vehicle || str(p.vehicle) === f.vehicle), // by the payment's own period
      };
    });
}

/**
 * Everything the Excel export needs: the outstanding records that are inside the filters (the screen's "Within selected filters"),
 * for one driver or for every driver matching the list search, never paged. One row per saved payment.
 */
export async function monitoringOutstanding(q: MonitoringQuery, driverId?: string) {
  const f = filtersOf(q);
  if (driverId !== undefined && !validId(driverId)) throw new AppError("Invalid driver id", 400);
  const driver: any = driverId ? await Driver.findById(driverId).lean() : null;
  if (driverId && !driver) throw new AppError("Driver not found", 404);
  const only = driver ? [String(driver._id)] : q.q ? (await Driver.find(driverFilter({ q: q.q })).distinct("_id")).map(String) : null;
  const { entries, payments, allot, proj } = await assignmentsOf(only);
  const inside = new Set(outstandingRecords(payments, allot, proj, f).filter((r) => r.inFilters).map((r) => r._id));
  const wanted = payments.filter((p) => inside.has(String(p._id)));
  const [full, drivers]: any[] = await Promise.all([
    SettlementPayment.find({ _id: { $in: wanted.map((p) => p._id) } }).lean(),
    Driver.find({ _id: { $in: wanted.map((p) => p.driver) } }).select("driverNumber oldDriverCode driverName mobileNumber").lean(),
  ]);
  const driverOf = new Map<string, any>(drivers.map((d: any) => [String(d._id), d]));
  const entryOf = new Map<string, any>(entries.map((e) => [`${e.driver}:${e.trackingVehicle}`, e]));
  const records = full.map((p: any) => {
    const key = `${p.driver}:${p.trackingVehicle}`;
    const e = entryOf.get(key);
    const d = driverOf.get(str(p.driver));
    const project = proj.get(str(p.project));
    const dates = campaignDates(project);
    return {
      payment: p, campaignKey: key,
      driverNumber: str(d?.driverNumber ?? p.driverNumber), oldDriverCode: str(d?.oldDriverCode), driverName: str(d?.driverName ?? p.driverName), mobileNumber: str(d?.mobileNumber),
      projectName: str(allot.get(str(p.allotment))?.projectName || project?.details?.projectName), clientName: str(p.clientName ?? e?.clientName),
      campaignStart: (e?.startDate ?? dates.start) as string | null, campaignEnd: (e?.endDate ?? dates.end) as string | null,
      campaignVehicles: (e ? [...new Set(e.vehicles.map((v: any) => v.vehicleNo).filter(Boolean))] : [p.vehicleNo].filter(Boolean)) as string[],
    };
  });
  const vehicle: any = f.vehicle ? await Vehicle.findById(f.vehicle).select("vehicleNo").lean() : null;
  return { records, driver, filters: { from: f.from, to: f.to, vehicleNo: f.vehicle ? str(vehicle?.vehicleNo) || "Unknown vehicle" : null, search: driver ? null : q.q ?? null } };
}
export type OutstandingExport = Awaited<ReturnType<typeof monitoringOutstanding>>;

/** One driver: the campaign timeline for the filters, and every unpaid payment, marked as inside or outside the filters. */
export async function monitoringDriver(id: string, q: MonitoringQuery) {
  if (!validId(id)) throw new AppError("Invalid driver id", 400);
  const f = filtersOf(q);
  const driver: any = await Driver.findById(id).lean();
  if (!driver) throw new AppError("Driver not found", 404);
  const { entries, payments, allot, proj } = await assignmentsOf([String(driver._id)]);
  const records = outstandingRecords(payments, allot, proj, f);
  const group = (rows: typeof records) => ({ count: rows.length, amount: money(rows) });
  return {
    driver: driverView(driver, entries),
    timeline: entries.filter((e) => matches(e, f)).map((e) => ({ ...e, driver: undefined })), // dropped from the JSON: the driver is above
    outstanding: {
      ...group(records),
      byStatus: OUTSTANDING.map((status) => ({ status, ...group(records.filter((r) => r.status === status)) })),
      inFilters: group(records.filter((r) => r.inFilters)),
      outsideFilters: group(records.filter((r) => !r.inFilters)),
      records,
    },
  };
}

/** Vehicle dropdown: vehicle master numbers. */
export async function monitoringVehicles(q?: string) {
  const term = q?.replace(/[\s-]/g, "") ?? "";
  const rows: any[] = await Vehicle.find({ vehicleNo: term ? new RegExp(esc(term), "i") : { $type: "string" } })
    .select("vehicleNo make model").sort({ vehicleNo: 1 }).limit(20).lean();
  return rows.map((v) => ({ _id: String(v._id), vehicleNo: v.vehicleNo, make: v.make ?? null, model: v.model ?? null }));
}
