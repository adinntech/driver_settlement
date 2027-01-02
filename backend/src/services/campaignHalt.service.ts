/* eslint-disable @typescript-eslint/no-explicit-any */
import { withExtension } from "../utils/campaignEnd.js";
import { TrackingVehicle } from "../models/TrackingVehicle.js";
import { Clearance } from "../models/Clearance.js";
import { CampaignHalt } from "../models/CampaignHalt.js";
import { Driver, DriverHistory } from "../models/Driver.js";
import { SettlementPayment } from "../models/SettlementPayment.js";
import { TrackingProject } from "../models/TrackingProject.js";
import { AllotmentEvent, VehicleAllotment } from "../models/VehicleAllotment.js";
import { AppError } from "../utils/AppError.js";
import { isYmd } from "../utils/dates.js";
import { istParts } from "../validators/availability.validator.js";
import { logAllotment } from "./allotment.core.js";
import { isForeign } from "../utils/workspace.js";
import { addDay } from "./campaignHalt.core.js";
import { changeDriver, driverInUseBlock, driverRows, driverUnavailableReason, releaseAllotmentDriver, reserveDriver, restoreDriver } from "./allotmentDriver.service.js";

/**
 * Campaign Halt & Resume. Halting pauses the campaign of one project vehicle: the allotment becomes HALTED (the vehicle stays held),
 * the original driver is released (Available Now, free for another project) and no salary / payment accrues for the halted days.
 * Resuming continues with the SAME driver (salary for the halted days is an explicit include / exclude decision) or a NEW driver
 * (the existing Change Driver rules, validation and RSA re-clearance). Nothing is rewritten: the halt rows, the append-only
 * allotment events and the driver history keep every step. Campaign dates are never moved here (the existing Extend does that).
 * No transactions: guarded updates + compensation, as in the allotment services.
 */

const validId = (id: unknown): id is string => typeof id === "string" && /^[a-f0-9]{24}$/i.test(id);
const DAY = 86_400_000;
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY) + 1;
const free = (b: Record<string, unknown>, k: string, label: string, max: number, errors: string[], required = false): string | null => {
  const v = b[k];
  if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) { if (required) errors.push(`${label} is required`); return null; }
  if (typeof v !== "string") { errors.push(`${label} is invalid`); return null; }
  const t = v.trim().replace(/\s+/g, " ");
  if (t.length > max) errors.push(`${label} is too long (max ${max})`);
  // eslint-disable-next-line no-control-regex -- rejects control characters in free text
  else if (!/^[^<>\u0000-\u001f\u007f]+$/u.test(t)) errors.push(`${label} contains invalid characters`);
  return t;
};
const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
const driverSnap = (a: any) => (a.driver ? { driverId: String(a.driver), driverNumber: a.driverNumber ?? null, driverName: a.driverName ?? null } : null);
const campaignDates = (project: any, tv: any) => {
  const p = withExtension(project, tv);
  const d = p?.details ?? {};
  const road = p?.projectType === "ROADSHOW";
  return { from: ((road ? d.startDate : d.fromDate) ?? null) as string | null, to: ((road ? d.endDate : d.toDate) ?? null) as string | null };
};

async function load(allotmentId: string) {
  if (!validId(allotmentId)) throw new AppError("Invalid allotment id", 400);
  const a: any = await VehicleAllotment.findById(allotmentId).lean();
  if (!a || isForeign(a.projectType)) throw new AppError("Allotment not found", 404); // a project of the other workspace does not exist here
  if (a.status !== "ACTIVE") throw new AppError("Only an active on-road campaign can be halted or resumed", 409);
  return a;
}

// ---------------------------------------------------------------- halt

export function validateHalt(input: unknown): { errors: string[]; data: { reason: string; haltDate: string; expectedResumeDate: string | null; remarks: string | null } | null } {
  const b = obj(input);
  const errors: string[] = [];
  const reason = free(b, "reason", "Halt reason", 300, errors, true);
  if (!isYmd(b.haltDate)) errors.push("Halt date is required");
  const exp = b.expectedResumeDate === undefined || b.expectedResumeDate === null || b.expectedResumeDate === "" ? null : b.expectedResumeDate;
  if (exp !== null && !isYmd(exp)) errors.push("Expected resume date is invalid");
  if (isYmd(b.haltDate) && isYmd(exp) && exp < b.haltDate) errors.push("Expected resume date cannot be before the halt date");
  const remarks = free(b, "remarks", "Remarks", 300, errors);
  return errors.length || !reason ? { errors, data: null } : { errors, data: { reason, haltDate: b.haltDate as string, expectedResumeDate: exp as string | null, remarks } };
}

export async function haltCampaign(allotmentId: string, input: unknown, username: string, now = new Date()) {
  const v = validateHalt(input);
  if (v.errors.length || !v.data) throw new AppError(v.errors.join("; "), 400);
  const h = v.data;
  const a = await load(allotmentId);
  if (a.campaignState === "HALTED") throw new AppError("This campaign is already halted", 409);
  if (!(await Clearance.exists({ allotment: a._id, status: "APPROVED", deliveryStatus: "DELIVERED" }))) throw new AppError("Only a delivered (On Road) vehicle can be halted", 409);

  const tv = String(a.trackingVehicle);
  const today = istParts(now).date;
  const camp = campaignDates(await TrackingProject.findById(a.project).lean(), await TrackingVehicle.findById(tv).select("extendedTo").lean());
  if (h.haltDate > today) throw new AppError("The halt date cannot be in the future", 400);
  if (camp.from && h.haltDate < camp.from) throw new AppError(`The halt date cannot be before the campaign start (${camp.from})`, 400);
  if (camp.to && h.haltDate > camp.to) throw new AppError(`The halt date cannot be after the campaign end (${camp.to})`, 400);
  if (await SettlementPayment.exists({ trackingVehicle: tv, category: "FINAL", status: { $ne: "REJECTED" } }).setOptions({ withDeleted: true }))
    throw new AppError("A final settlement exists for this vehicle: its campaign can no longer be halted", 409);
  const lastPaid: any = await SettlementPayment.findOne({ trackingVehicle: tv, category: "DAILY", status: { $ne: "REJECTED" } }).sort({ toDate: -1 }).select("toDate paymentNumber").lean();
  if (lastPaid && h.haltDate <= lastPaid.toDate)
    throw new AppError(`Daily payment ${lastPaid.paymentNumber} already covers up to ${lastPaid.toDate}; the halt date must be after it (approved payments are never changed)`, 409);
  const previous: any = await CampaignHalt.findOne({ trackingVehicle: tv }).sort({ cycle: -1 }).lean();
  if (previous?.status === "HALTED") throw new AppError("This campaign is already halted", 409);
  if (previous && h.haltDate < previous.resumeDate) throw new AppError(`The campaign was resumed on ${previous.resumeDate}; the next halt cannot start before that`, 400);

  const cycle = (previous?.cycle ?? 0) + 1;
  let row: any;
  try {
    row = (await CampaignHalt.create({
      reference: `HALT-${a.pifNumber}-${cycle}`, cycle, trackingVehicle: tv, project: a.project, allotment: a._id, vehicleNo: a.vehicleNo, trackupNumber: a.trackupNumber, pifNumber: a.pifNumber,
      status: "HALTED", reason: h.reason, haltDate: h.haltDate, expectedResumeDate: h.expectedResumeDate ?? undefined, remarks: h.remarks ?? undefined, driver: driverSnap(a), haltedBy: username,
    })).toObject();
  } catch (e) {
    if ((e as { code?: number }).code === 11000) throw new AppError("This campaign was just halted by someone else; refresh", 409);
    throw e;
  }
  const upd: any = await VehicleAllotment.findOneAndUpdate(
    { _id: a._id, status: "ACTIVE", campaignState: { $ne: "HALTED" } }, { $set: { campaignState: "HALTED", updatedBy: username } }, { returnDocument: "after" },
  ).lean();
  if (!upd) {
    await CampaignHalt.deleteOne({ _id: row._id, status: "HALTED" });
    throw new AppError("This allotment was just changed by someone else; refresh and retry", 409);
  }
  // the halt is logged first, then the driver release it causes, so the trail reads in the order things happened
  await logAllotment(a._id, "CAMPAIGN_HALTED", username, {
    reference: row.reference, cycle, reason: h.reason, haltDate: h.haltDate, expectedResumeDate: h.expectedResumeDate, remarks: h.remarks, driver: driverSnap(a), driverReleased: !!upd.activeDriver, vehicleNo: a.vehicleNo,
  });
  const released = await releaseAllotmentDriver(upd, { username, reason: `Campaign halted (${row.reference}): ${h.reason}` });
  if (released) await CampaignHalt.updateOne({ _id: row._id }, { $set: { driverReleased: true } });
  return campaignView(allotmentId, now);
}

// ---------------------------------------------------------------- resume

export function validateResume(input: unknown): { errors: string[]; data: { option: "SAME" | "NEW"; salaryIncluded: boolean | null; salaryReason: string | null; change: Record<string, unknown> } | null } {
  const b = obj(input);
  const errors: string[] = [];
  const option = b.option;
  if (option !== "SAME" && option !== "NEW") errors.push("Choose whether to continue with the same driver or a new driver");
  let salaryIncluded: boolean | null = null;
  const salaryReason = free(b, "salaryReason", "Salary reason", 300, errors);
  if (option === "SAME") {
    if (typeof b.salaryIncluded !== "boolean") errors.push("Say whether salary is included for the halted days");
    else salaryIncluded = b.salaryIncluded;
    if (salaryIncluded && !salaryReason) errors.push("Salary reason is required when salary is included for the halted days");
  }
  return errors.length ? { errors, data: null } : { errors, data: { option: option as "SAME" | "NEW", salaryIncluded, salaryReason, change: b } };
}

export async function resumeCampaign(allotmentId: string, input: unknown, username: string, now = new Date()) {
  const v = validateResume(input);
  if (v.errors.length || !v.data) throw new AppError(v.errors.join("; "), 400);
  const r = v.data;
  const a = await load(allotmentId);
  const halt: any = await CampaignHalt.findOne({ allotment: a._id, status: "HALTED" }).lean();
  if (a.campaignState !== "HALTED" || !halt) throw new AppError("This campaign is not halted", 409);
  const resumeDate = istParts(now).date;
  if (resumeDate < halt.haltDate) throw new AppError("The campaign cannot resume before its halt date", 409);
  const haltDays = resumeDate > halt.haltDate ? days(halt.haltDate, addDay(resumeDate, -1)) : 0;

  let resumeDriver: any;
  if (r.option === "SAME") {
    if (!halt.driver?.driverId) throw new AppError("This vehicle had no driver when it was halted: choose a new driver", 409);
    const d: any = await Driver.findById(halt.driver.driverId).lean();
    const why = driverUnavailableReason(d, now);
    if (why) throw new AppError(`${why}. Choose a new driver, or resume once the original driver is available`, 409);
    if (await VehicleAllotment.exists({ activeDriver: d._id }).setOptions({ allWorkspaces: true })) throw new AppError(`Driver ${d.driverNumber} is already assigned to another vehicle`, 409);
    const reserved = await reserveDriver(d, driverInUseBlock(a, a._id), username, now);
    if (!reserved) throw new AppError(`Driver ${d.driverNumber} is no longer available; the campaign stays halted`, 409);
    let upd: any;
    try {
      upd = await VehicleAllotment.findOneAndUpdate(
        { _id: a._id, status: "ACTIVE", campaignState: "HALTED", activeDriver: { $exists: false } },
        { $set: { activeDriver: d._id, campaignState: "ACTIVE", updatedBy: username }, $unset: { driverReleasedAt: 1 } }, { returnDocument: "after" },
      ).lean();
    } catch (e) {
      await restoreDriver(d._id, reserved.availability.revision, d.availability, username);
      if ((e as { code?: number }).code === 11000) throw new AppError(`Driver ${d.driverNumber} was just assigned to another vehicle; the campaign stays halted`, 409);
      throw e;
    }
    if (!upd) {
      await restoreDriver(d._id, reserved.availability.revision, d.availability, username);
      throw new AppError("This allotment was just changed by someone else; the campaign stays halted, refresh and retry", 409);
    }
    const rows = driverRows(d.availability, driverInUseBlock(a, a._id), d._id, username, `Resumed campaign ${halt.reference} on vehicle ${a.vehicleNo} (${a.trackupNumber})`);
    if (rows.length) await DriverHistory.insertMany(rows);
    resumeDriver = { driverId: String(d._id), driverNumber: d.driverNumber, driverName: d.driverName };
  } else {
    // The existing Change Driver, unchanged in its rules (availability, one-vehicle-per-driver, reason, travel deduction, attachments).
    // The halted allotment holds no driver; the original driver is the one replaced, and the replacement starts on the resume day.
    const upd: any = await changeDriver(allotmentId, { ...r.change, completedDay: false }, username, now, undefined, true);
    resumeDriver = { driverId: String(upd.driver), driverNumber: upd.driverNumber, driverName: upd.driverName };
  }
  const done = await CampaignHalt.updateOne({ _id: halt._id, status: "HALTED" }, { $set: {
    status: "RESUMED", resumeDate, haltDays, resumeOption: r.option, resumeDriver, resumedBy: username, resumedAt: now,
    ...(r.option === "SAME" ? { salaryIncluded: r.salaryIncluded, salaryReason: r.salaryReason ?? undefined } : { salaryIncluded: false }),
  } });
  if (!done.modifiedCount) throw new AppError("The resume was applied but the halt record could not be closed; contact support with the reference " + halt.reference, 500);
  await logAllotment(a._id, "CAMPAIGN_RESUMED", username, {
    reference: halt.reference, cycle: halt.cycle, resumeDate, haltDate: halt.haltDate, haltDays, option: r.option, from: halt.driver, to: resumeDriver,
    salary: r.option === "SAME" ? { included: r.salaryIncluded, reason: r.salaryReason, fromDate: halt.haltDate, toDate: haltDays ? addDay(resumeDate, -1) : null, days: haltDays, policy: "Same per-day rate and Sunday rule as a working day", reference: halt.reference }
      : { included: false, reason: "Original driver replaced on resume: halted days are not paid to either driver", fromDate: halt.haltDate, toDate: haltDays ? addDay(resumeDate, -1) : null, days: haltDays, reference: halt.reference },
    vehicleNo: a.vehicleNo,
  });
  return campaignView(allotmentId, now);
}

// ---------------------------------------------------------------- view + timeline

export async function campaignView(allotmentId: string, now = new Date()) {
  if (!validId(allotmentId)) throw new AppError("Invalid allotment id", 400);
  const a: any = await VehicleAllotment.findById(allotmentId).lean();
  if (!a || isForeign(a.projectType)) throw new AppError("Allotment not found", 404);
  const tv = String(a.trackingVehicle);
  const today = istParts(now).date;
  const [halts, proj, clearance, finals, events]: any[] = await Promise.all([
    CampaignHalt.find({ trackingVehicle: tv }).sort({ cycle: 1 }).lean(),
    TrackingProject.findById(a.project).lean(),
    Clearance.findOne({ allotment: a._id, status: "APPROVED", deliveryStatus: "DELIVERED" }).select("deliveredOn deliveredAt").lean(),
    SettlementPayment.find({ trackingVehicle: tv, category: "FINAL", status: { $in: ["APPROVED", "COMPLETED"] } }).select("paymentNumber status driverName updatedAt").setOptions({ withDeleted: true }).lean(),
    AllotmentEvent.find({ allotment: { $in: await VehicleAllotment.find({ trackingVehicle: tv }).distinct("_id") }, action: { $in: ["ALLOTTED", "DRIVER_ASSIGNED", "DRIVER_CHANGED", "DRIVER_RELEASED", "CAMPAIGN_HALTED", "CAMPAIGN_RESUMED", "EXTENDED"] } }).sort({ createdAt: 1, _id: 1 }).lean(),
  ]);
  const saved: any = await TrackingVehicle.findById(tv).select("extendedTo").lean();
  const camp = campaignDates(proj, saved);
  const open = halts.find((h: any) => h.status === "HALTED") ?? null;
  const haltedDays = halts.reduce((s: number, h: any) => {
    if (h.status === "HALTED") return s + (today >= h.haltDate ? days(h.haltDate, today) : 0);
    return s + (h.haltDays ?? 0);
  }, 0);
  const lastDay = camp.to && camp.to < today ? camp.to : today;
  const elapsed = camp.from && lastDay >= camp.from ? days(camp.from, lastDay) : 0;
  const state = finals.length ? "COMPLETED" : open ? "HALTED" : halts.length ? "RESUMED" : "ACTIVE";

  type Item = { at: string; type: string; title: string; detail: string | null; by: string | null };
  const tl: Item[] = [];
  const iso = (d: any) => new Date(d).toISOString();
  const started = clearance?.deliveredOn ?? clearance?.deliveredAt ?? a.allottedAt;
  tl.push({ at: iso(started), type: "STARTED", title: "Campaign started", detail: `Vehicle ${a.vehicleNo} on road${camp.from ? ` · campaign ${camp.from} to ${camp.to ?? "—"}` : ""}`, by: null });
  for (const e of events) {
    const d = e.details ?? {};
    if (e.action === "DRIVER_ASSIGNED") tl.push({ at: iso(e.createdAt), type: "DRIVER", title: "Driver assigned", detail: `${d.driverNumber ?? ""} ${d.driverName ?? ""}`.trim() || null, by: e.username });
    else if (e.action === "DRIVER_CHANGED") tl.push({ at: iso(e.createdAt), type: "DRIVER", title: "Driver changed", detail: `${d.from?.driverName ?? "—"} → ${d.to?.driverName ?? "—"}: ${d.reason ?? ""}`, by: e.username });
    else if (e.action === "EXTENDED") tl.push({ at: iso(e.createdAt), type: "EXTENDED", title: d.extension === "VEHICLE_DELAY" ? "Vehicle delay approved" : "Campaign extended", detail: d.extension ? `${d.fromDate} → ${d.toDate}` : null, by: e.username });
    else if (e.action === "CAMPAIGN_HALTED") {
      tl.push({ at: iso(e.createdAt), type: "HALTED", title: `Campaign halted from ${d.haltDate}`, detail: `${d.reason}${d.expectedResumeDate ? ` · expected resume ${d.expectedResumeDate}` : ""}${d.remarks ? ` · ${d.remarks}` : ""} (${d.reference})`, by: e.username });
    } else if (e.action === "DRIVER_RELEASED" && /^Campaign halted/.test(d.reason ?? "")) {
      tl.push({ at: iso(e.createdAt), type: "RELEASED", title: "Driver released", detail: `${d.driverNumber ?? ""} ${d.driverName ?? ""}`.trim() + " is available for other projects", by: e.username });
    } else if (e.action === "DRIVER_RELEASED") {
      // any other release (automatic or with the vehicle): the vehicle may still be on road without a driver
      tl.push({ at: iso(e.createdAt), type: "RELEASED", title: e.username === "SYSTEM" ? "Driver released automatically" : "Driver released", detail: `${`${d.driverNumber ?? ""} ${d.driverName ?? ""}`.trim()}${d.reason ? ` · ${d.reason}` : ""}` || null, by: e.username });
    } else if (e.action === "CAMPAIGN_RESUMED") {
      tl.push({ at: iso(e.createdAt), type: "RESUMED", title: `Campaign resumed on ${d.resumeDate}`, detail: `${d.haltDays} halted day(s) · ${d.option === "SAME" ? "same driver" : "new driver"}: ${d.to?.driverName ?? "—"} (${d.reference})`, by: e.username });
      if (d.salary) tl.push({ at: iso(e.createdAt), type: "SALARY", title: d.salary.included ? "Salary included for halted days" : "Salary excluded for halted days", detail: `${d.salary.fromDate ?? "—"} to ${d.salary.toDate ?? "—"} (${d.salary.days} day(s)) · ${d.salary.reason ?? ""} (${d.salary.reference})`, by: e.username });
    }
  }
  // temporary assignment of the released driver while the campaign was halted
  for (const h of halts) {
    if (!h.driver?.driverId || !h.driverReleased) continue;
    const to = h.status === "RESUMED" ? h.resumedAt : now;
    const rows: any[] = await DriverHistory.find({ driver: h.driver.driverId, createdAt: { $gt: h.createdAt, $lte: to }, newStatus: "IN_USE" }).sort({ createdAt: 1 }).lean();
    for (const r of rows) {
      if (h.status === "RESUMED" && h.resumeOption === "SAME" && /^Resumed campaign/.test(r.reason ?? "")) continue;
      tl.push({ at: iso(r.createdAt), type: "TEMP", title: "Temporary project assignment", detail: r.reason ?? null, by: r.username });
    }
  }
  for (const f of finals) tl.push({ at: iso(f.updatedAt), type: "COMPLETED", title: `Final settlement ${String(f.status).toLowerCase()}`, detail: `${f.paymentNumber}${f.driverName ? ` · ${f.driverName}` : ""}`, by: null });
  tl.sort((x, y) => x.at.localeCompare(y.at));

  return {
    allotment: String(a._id), trackingVehicle: tv, state, halted: !!open,
    campaignFrom: camp.from, campaignTo: camp.to, allotmentEnd: a.projectEnd ?? null,
    revisedEndDate: a.projectEnd && camp.to && a.projectEnd !== camp.to ? a.projectEnd : saved?.extendedTo ?? null,
    haltedDays, executionDays: Math.max(elapsed - haltedDays, 0), elapsedDays: elapsed,
    openHalt: open ? { reference: open.reference, haltDate: open.haltDate, reason: open.reason, expectedResumeDate: open.expectedResumeDate ?? null, remarks: open.remarks ?? null, driver: open.driver } : null,
    halts: halts.map((h: any) => ({ reference: h.reference, cycle: h.cycle, status: h.status, haltDate: h.haltDate, resumeDate: h.resumeDate ?? null, haltDays: h.haltDays ?? null, reason: h.reason, driver: h.driver, resumeDriver: h.resumeDriver ?? null, resumeOption: h.resumeOption ?? null, salaryIncluded: h.salaryIncluded ?? null })),
    timeline: tl,
  };
}
