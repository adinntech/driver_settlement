/* eslint-disable @typescript-eslint/no-explicit-any */
import { DriverAdvance } from "../models/DriverAdvance.js";
import { countedHistorical } from "../models/HistoricalSuspense.js";
import { SettlementPayment } from "../models/SettlementPayment.js";
import { SuspenseCarryForward } from "../models/SuspenseCarryForward.js";
import { TrackingProject } from "../models/TrackingProject.js";
import { TrackingVehicle } from "../models/TrackingVehicle.js";
import { VehicleAllotment } from "../models/VehicleAllotment.js";
import { businessRange } from "../utils/businessDate.js";
import { driverPeriod } from "./driverPeriods.js";
import { withExtension } from "../utils/campaignEnd.js";

/**
 * Historical suspense carry-forward and the advances behind it. No balance is stored:
 *   outstanding of a source = its amount - what non-rejected Final Settlements took from it.
 * A source is a historical Final Settlement with an excess, or an active "Carry Forward" of RSA. Nothing here writes.
 */
const paise = (n: unknown) => Math.round((Number(n) || 0) * 100);
const startOf = (d: string) => new Date(`${d}T00:00:00+05:30`);
const ymd = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
const campaignDates = async (project: unknown, tv?: any) => {
  const saved: any = await TrackingProject.findById(project).setOptions({ withDeleted: true, allWorkspaces: true }).lean();
  const p = withExtension(saved, tv);
  const d = p?.details ?? {};
  const road = p?.projectType === "ROADSHOW";
  return { type: p?.projectType as string | undefined, from: ((road ? d.startDate : d.fromDate) ?? null) as string | null, to: ((road ? d.endDate : d.toDate) ?? null) as string | null };
};

/** Project id -> project type, for the workspace label of records that do not carry it themselves. */
export async function workspacesOf(projects: unknown[]): Promise<Map<string, string>> {
  const rows: any[] = projects.length ? await TrackingProject.find({ _id: { $in: projects } }).select("projectType").setOptions({ withDeleted: true, allWorkspaces: true }).lean() : [];
  return new Map(rows.map((p) => [String(p._id), p.projectType]));
}

/** Historical sources only: a Historical allotment, or submitted Previous Data of this driver on this project vehicle. */
export async function isHistoricalSource(trackingVehicle: string, driver: string): Promise<boolean> {
  if (await VehicleAllotment.exists({ trackingVehicle, driver, status: "HISTORICAL" })) return true;
  return (await countedHistorical(trackingVehicle, driver)).length > 0;
}

type Claim = { paise: number; by: { paymentNumber: string; status: string; amount: number }[] };

/** What every non-rejected Final Settlement of the driver took from each source. Deleted projects still count. */
export async function claimsOf(driver: string, exceptId?: string): Promise<Map<string, Claim>> {
  const finals: any[] = await SettlementPayment.find({ driver, category: "FINAL", status: { $ne: "REJECTED" }, "data.carriedSuspense.0": { $exists: true }, ...(exceptId ? { _id: { $ne: exceptId } } : {}) })
    .select("paymentNumber status data.carriedSuspense").setOptions({ withDeleted: true }).lean();
  const out = new Map<string, Claim>();
  for (const f of finals)
    for (const c of f.data.carriedSuspense) {
      const e = out.get(c.sourceId) ?? { paise: 0, by: [] };
      e.paise += paise(c.amount);
      e.by.push({ paymentNumber: f.paymentNumber, status: f.status, amount: c.amount });
      out.set(c.sourceId, e);
    }
  return out;
}

export interface CarrySource {
  sourceType: "FINAL" | "CARRY_FORWARD"; sourceId: string; reference: string; projectId: string; trackingVehicle: string;
  pifNumber: string; vehicleNo: string | null; amount: number;
  workspace?: string; // of the project it comes from
}

/** The open sources of a driver, oldest first, with what is still outstanding on each. */
export async function openSources(driver: string, exceptId?: string, before?: string | null): Promise<CarrySource[]> {
  const [finals, marks, claims]: any[] = await Promise.all([
    SettlementPayment.find({ driver, category: "FINAL", status: { $ne: "REJECTED" }, "data.suspenseExcess": { $gt: 0 }, ...(exceptId ? { _id: { $ne: exceptId } } : {}) }).lean(),
    SuspenseCarryForward.find({ driver, status: "ACTIVE" }).lean(),
    claimsOf(driver, exceptId),
  ]);
  const types = await workspacesOf([...finals, ...marks].map((x: any) => x.project));
  const all = [
    ...finals.filter((p: any) => !before || !p.toDate || p.toDate < before).map((p: any) => ({ at: p.fromDate ? startOf(p.fromDate) : p.createdAt, sourceType: "FINAL" as const, reference: p.paymentNumber as string, p, total: p.data.suspenseExcess })),
    ...marks.map((m: any) => ({ at: m.markedAt, sourceType: "CARRY_FORWARD" as const, reference: `Carry Forward ${m.pifNumber}`, p: m, total: m.amount })),
  ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  return all.map(({ sourceType, reference, p, total }) => ({
    sourceType, sourceId: String(p._id), reference, projectId: String(p.project), trackingVehicle: String(p.trackingVehicle), pifNumber: p.pifNumber ?? "", vehicleNo: p.vehicleNo ?? null, workspace: types.get(String(p.project)),
    amount: (paise(total) - (claims.get(String(p._id))?.paise ?? 0)) / 100,
  })).filter((s) => s.amount > 0);
}

/**
 * The driver advances that count towards the suspense of one project vehicle.
 *  - An advance owned by a historical source of another project vehicle never counts again, whatever the dates now say.
 *  - A historical source counts only advances dated within its campaign, and none that another Final Settlement deducted.
 *    Those it already recorded stay with it even if the campaign dates are corrected.
 *  - Otherwise (live projects) the rule is unchanged: every advance since the campaign start. Only an advance that a Final Settlement
 *    of the other workspace has already deducted is left out: payments are common, so it is never deducted once in each workspace.
 */
export async function advancesFor(trackingVehicle: string, driver: string, campaignFrom: string | null): Promise<any[]> {
  const [finals, marks, claims, historical]: any[] = await Promise.all([
    SettlementPayment.find({ driver, category: "FINAL" }).select("project projectType trackingVehicle status submittedAt data.suspenseSource data.advanceIds").setOptions({ withDeleted: true }).lean(),
    SuspenseCarryForward.find({ driver, status: "ACTIVE" }).setOptions({ withDeleted: true }).lean(),
    claimsOf(driver),
    isHistoricalSource(trackingVehicle, driver),
  ]);
  const here = (x: any) => String(x.trackingVehicle) === trackingVehicle;
  // a rejected source whose excess was already recovered keeps its advances
  const owners: { trackingVehicle: unknown; ids: string[] }[] = [
    ...finals.filter((f: any) => f.data?.suspenseSource && (f.status !== "REJECTED" || claims.has(String(f._id)))).map((f: any) => ({ trackingVehicle: f.trackingVehicle, ids: f.data.advanceIds ?? [] })),
    ...marks.map((m: any) => ({ trackingVehicle: m.trackingVehicle, ids: (m.advances ?? []).map((a: any) => a.advance) })),
  ];
  const elsewhere = new Set(owners.filter((o) => !here(o)).flatMap((o) => o.ids));

  if (!historical) {
    const range = businessRange("advanceOn", "submittedAt", { $gte: startOf(campaignFrom ?? "1970-01-01") });
    const live: any[] = await DriverAdvance.find({ driver, ...range }).sort({ submittedAt: 1 }).lean();
    // a driver replaced before the campaign ended: advances after their last day belong to their later work
    const tvRow: any = await TrackingVehicle.findById(trackingVehicle).select("project extendedTo").lean();
    const dates = await campaignDates(tvRow?.project, tvRow);
    const period = await driverPeriod(trackingVehicle, driver, { fromDate: dates.from, toDate: dates.to });
    const until = period?.to && dates.to && period.to < dates.to ? period.to : null;
    const deductedBy = (rows: any[]) => new Set<string>(rows.filter((f) => f.status !== "REJECTED").flatMap((f) => f.data?.advanceIds ?? []).map(String));
    const own = deductedBy(finals.filter(here));
    const other = deductedBy(finals.filter((f: any) => !here(f) && !!dates.type && f.projectType !== dates.type));
    return live.filter((a) => !elsewhere.has(String(a._id)) && (own.has(String(a._id)) || !other.has(String(a._id))) && (!until || ymd(new Date(a.advanceOn ?? a.submittedAt)) <= until));
  }

  const mine = new Set(owners.filter(here).flatMap((o) => o.ids));
  const all: any[] = await DriverAdvance.find({ driver }).sort({ submittedAt: 1 }).lean();
  const on = (a: any) => new Date(a.advanceOn ?? a.submittedAt);
  const tv: any = await TrackingVehicle.findById(trackingVehicle).select("project extendedTo").lean();
  const camp = await campaignDates(tv?.project, tv);
  const from = camp.from ?? campaignFrom;
  // advances that a Final Settlement of another project vehicle has deducted (older ones did not record which: by their rule)
  const deducted = new Set<string>();
  for (const f of finals.filter((x: any) => x.status !== "REJECTED" && !here(x))) {
    if (f.data?.advanceIds?.length) for (const id of f.data.advanceIds) deducted.add(id);
    else {
      const start = startOf((await campaignDates(f.project)).from ?? "1970-01-01");
      for (const a of all)
        if (on(a) >= start && new Date(a.createdAt) <= new Date(f.submittedAt)) deducted.add(String(a._id));
    }
  }
  return all.filter((a) => {
    const id = String(a._id);
    if (elsewhere.has(id)) return false;
    if (mine.has(id)) return true;
    return !deducted.has(id) && (!from || on(a) >= startOf(from)) && (!camp.to || ymd(on(a)) <= camp.to);
  });
}

/**
 * Applies the recovery order to a validated final settlement: Gross, normal deductions, its own suspense, then carried amounts
 * (oldest first). Only a historical source may keep an excess of its own. `data` is updated in place.
 */
export function settleSuspense(data: any, o: { split?: boolean; historical: boolean; sources: CarrySource[]; advanceIds: string[] }) {
  const own = paise(data.suspenseAmount);
  const manual = paise(data.totalDeduction) - own;
  const room = paise(data.gross) - manual;
  // Net = Gross - deductions - the suspense already paid, in full. A negative Net is what the driver owes: it is carried by the closing balance
  const taken = own;
  let left = room - taken;
  const carried: Record<string, unknown>[] = [];
  for (const s of o.sources) {
    const part = Math.min(left, paise(s.amount));
    if (part <= 0) continue;
    left -= part;
    carried.push({ ...s, amount: part / 100 });
  }
  const carriedP = room - taken - left;
  data.suspenseAmount = taken / 100;
  if (o.historical || o.split) data.suspenseSource = true;
  if (carriedP) Object.assign(data, { carriedSuspense: carried, carriedTotal: carriedP / 100 });
  if (o.advanceIds.length) data.advanceIds = o.advanceIds;
  data.totalDeduction = (manual + taken + carriedP) / 100;
  data.netAmount = left / 100;
}
