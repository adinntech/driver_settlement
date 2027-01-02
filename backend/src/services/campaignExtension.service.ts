/* eslint-disable @typescript-eslint/no-explicit-any */
import { CampaignExtension } from "../models/CampaignExtension.js";
import { Clearance } from "../models/Clearance.js";
import { Driver, DriverHistory } from "../models/Driver.js";
import { TrackingProject } from "../models/TrackingProject.js";
import { TrackingVehicle } from "../models/TrackingVehicle.js";
import { Vehicle, VehicleHistory } from "../models/Vehicle.js";
import { VehicleAllotment } from "../models/VehicleAllotment.js";
import { Budget } from "../models/Budget.js";
import { AppError } from "../utils/AppError.js";
import { COMPLETION_BUFFER_HOURS, autoCompleteAt, projectEnd, withExtension } from "../utils/campaignEnd.js";
import { isYmd } from "../utils/dates.js";
import { parseAttachments } from "../validators/allotment.validator.js";
import { istParts, validateAvailability } from "../validators/availability.validator.js";
import { CURRENT_ALLOTMENT, logAllotment } from "./allotment.core.js";
import { availabilityInput, reserveVehicle, restoreVehicle, unavailableReason } from "./allotment.service.js";
import { driverInUseBlock, driverRows, driverUnavailableReason, reserveDriver, restoreDriver, syncDriverSchedule } from "./allotmentDriver.service.js";
import { availabilityHistory, projectFromTracking, releaseDueVehicles } from "./availability.service.js";
import { resolveBd } from "./bdContact.service.js";
import { EXTENSION_LABEL, assertNotSettled } from "./campaignExtension.core.js";
import { notifyRole, notifyUsername } from "./notification.service.js";
import { listOnRoadVehicles, type OnRoadQuery } from "./onRoad.service.js";
import { attachmentUrl } from "./storage.service.js";

/**
 * Expiring Campaigns (RBP): Complete, Campaign Extend (Roadshow) and Vehicle Delay (both verticals).
 *   Campaign Extend: request -> extra budget -> RSOM approves the budget -> new end date.
 *   Vehicle Delay:   request -> RSOM approves the delay -> extra budget -> RSOM approves the budget -> new end date.
 * Until then nothing about the campaign changes: a vehicle whose old end date and buffer pass is released as usual.
 */
export const EXPIRING_DAYS = 5;
export const MAX_EXTENSION_PROOF_BYTES = 1024 * 1024;
const validId = (id: unknown): id is string => typeof id === "string" && /^[a-f0-9]{24}$/i.test(id);
const addDays = (s: string, n: number) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const dmy = (s: string) => s.split("-").reverse().join("-");
const file = (x: any) => (x ? { name: x.name, size: x.size, mimeType: x.mimeType, url: attachmentUrl(x) } : null);

const view = (r: any) => ({
  _id: String(r._id), type: r.type, status: r.status, open: !!r.open, trackingVehicle: String(r.trackingVehicle), projectType: r.projectType, trackupNumber: r.trackupNumber ?? null, pifNumber: r.pifNumber ?? null,
  clientName: r.clientName ?? null, vehicleNo: r.vehicleNo ?? null, driverName: r.driverName ?? null, fromDate: r.fromDate, toDate: r.toDate, billing: r.billing ?? null,
  bd: r.bd ? { name: r.bd.name, employeeCode: r.bd.employeeCode ?? null, email: r.bd.email ?? null } : null, proof: file(r.proof), reason: r.reason ?? null, attachments: (r.attachments ?? []).map(file),
  delayDecision: r.delayDecision ?? null, delayRemarks: r.delayRemarks ?? null, delayReviewedBy: r.delayReviewedBy ?? null, delayReviewedAt: r.delayReviewedAt ?? null, requestedBy: r.requestedBy, createdAt: r.createdAt,
});

/** The request behind a budget, for RSOM's review. */
export async function extensionDetail(id: unknown) {
  const r = await CampaignExtension.findById(id).lean();
  return r ? view(r) : null;
}

// ---------------------------------------------------------------- RBP: list

/** On Road campaigns ending within 5 days or still in the buffer after their end, and every campaign with an undecided request. */
export async function listExpiring(q: OnRoadQuery, now = new Date()) {
  const today = istParts(now).date;
  const last = addDays(today, EXPIRING_DAYS);
  const [road, requests]: any[] = await Promise.all([listOnRoadVehicles({ ...q, ended: true }, now), CampaignExtension.find({ open: true }).sort({ createdAt: -1 }).lean()]);
  const byVehicle = new Map<string, any>(requests.map((r: any) => [String(r.trackingVehicle), r]));
  // once the end date is over: when the vehicle is released by itself. A Next Available time set by RBP decides before the buffer does
  const ended = road.items.filter((x: any) => x.campaignToDate && x.campaignToDate < today).map((x: any) => x.trackingVehicle);
  const set = new Map((await VehicleAllotment.find({ trackingVehicle: { $in: ended }, status: "ACTIVE", nextAvailableAt: { $ne: null } }).select("trackingVehicle nextAvailableAt").lean()).map((a: any) => [String(a.trackingVehicle), a.nextAvailableAt as Date]));
  const releaseAt = (x: any): Date => set.get(x.trackingVehicle) ?? new Date(`${autoCompleteAt(x.campaignToDate)}:00+05:30`);
  const due = (x: any) => {
    const end: string | null = x.campaignToDate;
    return !!end && end <= last && (end >= today || (!x.completionConfirmed && now < releaseAt(x)));
  };
  const items = road.items.filter((x: any) => due(x) || byVehicle.has(x.trackingVehicle)).map((x: any) => {
    const r = byVehicle.get(x.trackingVehicle);
    byVehicle.delete(x.trackingVehicle);
    return {
      trackingVehicle: x.trackingVehicle, trackupNumber: x.trackupNumber, pifNumber: x.pifNumber, projectType: x.projectType, clientName: x.clientName, toLocation: x.toLocation, vehicleNo: x.vehicleNo,
      driverName: x.driverName, driverNumber: x.driverNumber, campaignFromDate: x.campaignFromDate, campaignToDate: x.campaignToDate, halted: x.campaignState === "HALTED", released: false,
      completionConfirmed: x.completionConfirmed, request: r ? view(r) : null,
    };
  });
  for (const i of items) {
    if (i.campaignToDate >= today || i.halted) continue; // a halt holds the vehicle
    const at = releaseAt(i);
    i.autoComplete = { at: at.toISOString(), from: set.has(i.trackingVehicle) ? null : new Date(at.getTime() - COMPLETION_BUFFER_HOURS * 3_600_000).toISOString() };
  }
  // released while the request was undecided: no longer on road, but RBP still has to finish or cancel the request
  const term = q.q?.trim().toLowerCase();
  for (const r of byVehicle.values()) {
    if (term && ![r.trackupNumber, r.pifNumber, r.clientName, r.vehicleNo, r.driverName].some((v) => String(v ?? "").toLowerCase().includes(term))) continue;
    items.push({
      trackingVehicle: String(r.trackingVehicle), trackupNumber: r.trackupNumber, pifNumber: r.pifNumber, projectType: r.projectType, clientName: r.clientName, toLocation: null, vehicleNo: r.vehicleNo,
      driverName: r.driverName, driverNumber: null, campaignFromDate: null, campaignToDate: r.fromDate, halted: false, released: true, completionConfirmed: false, request: view(r),
    });
  }
  for (const i of items) i.daysLeft = i.released ? null : Math.round((Date.parse(i.campaignToDate) - Date.parse(today)) / 86_400_000);
  items.sort((a: any, b: any) => String(a.campaignToDate).localeCompare(String(b.campaignToDate)) || String(a.pifNumber).localeCompare(String(b.pifNumber)));
  return { items, total: items.length, days: EXPIRING_DAYS };
}

// ---------------------------------------------------------------- RBP: commands

/** The project vehicle with its current On Road allotment and effective end date. */
async function load(tvId: string) {
  if (!validId(tvId)) throw new AppError("Invalid vehicle id", 400);
  const tv: any = await TrackingVehicle.findById(tvId).lean();
  const project: any = tv && (await TrackingProject.findById(tv.project).lean());
  if (!project) throw new AppError("Project vehicle not found", 404);
  const a: any = await VehicleAllotment.findOne({ trackingVehicle: tvId, status: { $in: CURRENT_ALLOTMENT } }).lean();
  if (!a) throw new AppError("This campaign is already completed: the vehicle is no longer on road", 409);
  if (a.status === "ACTIVE" && !(await Clearance.exists({ allotment: a._id, status: "APPROVED", deliveryStatus: "DELIVERED" }))) throw new AppError("Only a delivered (On Road) vehicle can be completed or extended", 409);
  const end = projectEnd(withExtension(project, tv));
  if (!isYmd(end)) throw new AppError("The campaign period of this project is not set", 409);
  return { tv, project, a, end };
}

/** The campaign ends on its given end date: no buffer, the vehicle and driver are Available once that date is over. */
export async function confirmCompletion(tvId: string, username: string, now = new Date()) {
  const { a, end } = await load(tvId);
  if (await CampaignExtension.exists({ trackingVehicle: tvId, open: true })) throw new AppError("This campaign has an open extension request; cancel it before completing", 409);
  if (end > addDays(istParts(now).date, 1)) throw new AppError("A campaign can be completed from one day before its end date", 409);
  const u = await VehicleAllotment.updateOne({ _id: a._id, status: a.status, completionConfirmedAt: { $exists: false } }, { $set: { completionConfirmedAt: now, completionConfirmedBy: username, updatedBy: username } });
  if (!u.modifiedCount) throw new AppError("This campaign is already marked as completed", 409);
  await logAllotment(a._id, "CAMPAIGN_COMPLETED", username, { endDate: end, vehicleNo: a.vehicleNo });
  if (end < istParts(now).date) await releaseDueVehicles(now); // already over: do not wait for the scheduler
  return { trackingVehicle: tvId, endDate: end };
}

const reasonText = (v: unknown, label: string, required: boolean): string | undefined => {
  const t = typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "";
  if (!t && required) throw new AppError(`${label} is required`, 400);
  // eslint-disable-next-line no-control-regex -- rejects control characters in free text
  if (t && (t.length > 500 || !/^[^<>\u0000-\u001f\u007f]+$/u.test(t))) throw new AppError(`${label} is invalid (max 500 characters)`, 400);
  return t || undefined;
};

export async function requestExtension(tvId: string, input: unknown, username: string) {
  const b = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const delay = b.type === "VEHICLE_DELAY";
  if (!delay && b.type !== "CAMPAIGN_EXTENDED") throw new AppError("Choose Campaign Extend or Vehicle Delay", 400);
  const { project, a, end } = await load(tvId);
  if (!delay && project.projectType !== "ROADSHOW") throw new AppError("Campaign Extend is only for Roadshow; use Vehicle Delay", 400);
  if (a.campaignState === "HALTED") throw new AppError("This campaign is halted; resume it before extending", 409);
  if (!isYmd(b.toDate)) throw new AppError("Select the new end date", 400);
  if (b.toDate <= end) throw new AppError(`The new end date must be after the current end date (${dmy(end)})`, 400);
  if (b.toDate > addDays(end, 366)) throw new AppError("The new end date is too far ahead (maximum one year)", 400);
  if (a.driver) await assertNotSettled(tvId, a.driver);
  if (await CampaignExtension.exists({ trackingVehicle: tvId, open: true })) throw new AppError("This campaign already has an open extension request", 409);
  const budget: any = await Budget.findOne({ vehicle: tvId }).select("approvalStatus approvedVersion").lean();
  if (!budget?.approvedVersion) throw new AppError("The budget of this vehicle is not approved by RSOM", 409);
  if (!delay && budget.approvalStatus === "PENDING") throw new AppError("The budget of this vehicle is waiting for RSOM; extend after that decision", 409);

  const errors: string[] = [];
  let fields: Record<string, unknown>;
  if (delay) {
    fields = { reason: reasonText(b.reason, "Delay reason", true), attachments: parseAttachments(b.attachments, errors), status: "DELAY_PENDING", delayDecision: "PENDING" };
  } else {
    if (b.billing !== "BILLABLE" && b.billing !== "FOC") throw new AppError("Choose Billable or FOC", 400);
    const [proof] = parseAttachments(b.proof ? [b.proof] : [], errors);
    if (!proof && !errors.length) errors.push("Proof of Extension (PDF) is required");
    if (proof && (proof.mimeType !== "application/pdf" || proof.size > MAX_EXTENSION_PROOF_BYTES)) errors.push("Proof of Extension must be a PDF of at most 1 MB");
    if (errors.length) throw new AppError(errors.join("; "), 400);
    const bd = await resolveBd(b.bdId, b.bdEmployeeCode);
    fields = { billing: b.billing, bd: { id: bd._id, name: bd.name, employeeCode: bd.employeeCode, email: bd.email }, proof, status: "BUDGET_REQUIRED" };
  }
  if (errors.length) throw new AppError(errors.join("; "), 400);
  let r: any;
  try {
    r = await CampaignExtension.create({
      ...fields, type: b.type, open: true, project: project._id, trackingVehicle: tvId, allotment: a._id, projectType: project.projectType, trackupNumber: a.trackupNumber, pifNumber: a.pifNumber,
      clientName: project.clientName, vehicleNo: a.vehicleNo, driverName: a.driverName, fromDate: end, toDate: b.toDate, requestedBy: username,
    });
  } catch (e) {
    if ((e as { code?: number }).code === 11000) throw new AppError("This campaign already has an open extension request", 409);
    throw e;
  }
  // the campaign goes on after all: an earlier Complete no longer counts, so the buffer applies again
  await VehicleAllotment.updateOne({ _id: a._id, completionConfirmedAt: { $exists: true } }, { $unset: { completionConfirmedAt: 1, completionConfirmedBy: 1 } });
  if (delay)
    await notifyRole("RSOM", {
      type: "DELAY_SUBMITTED", title: "Vehicle delay waiting for your approval", workspace: project.projectType,
      message: `${project.clientName} · ${a.trackupNumber} · PIF ${a.pifNumber} · ${a.vehicleNo ?? ""} · ${dmy(end)} → ${dmy(b.toDate)} · Reason: ${r.reason}`,
      link: "/rsom/vehicle-delays", meta: { request: String(r._id) }, dedupeKey: `DELAY_SUB:${r._id}`,
    });
  return view(r);
}

/** Withdraws an undecided request. Not while RSOM is reviewing its budget. */
export async function cancelExtension(id: string, username: string, now = new Date()) {
  if (!validId(id)) throw new AppError("Invalid request id", 400);
  const r: any = await CampaignExtension.findOneAndUpdate(
    { _id: id, open: true, status: { $in: ["DELAY_PENDING", "BUDGET_REQUIRED", "BUDGET_REJECTED"] } }, { $set: { status: "CANCELLED", closedBy: username, closedAt: now }, $unset: { open: 1 } }, { returnDocument: "after" },
  ).lean();
  if (!r) throw new AppError("This request can no longer be cancelled: it is decided or its budget is with RSOM", 409);
  await Budget.updateOne({ vehicle: r.trackingVehicle, "extension.request": id }, { $unset: { extension: 1 } }, { timestamps: false });
  return view(r);
}

// ---------------------------------------------------------------- RSOM: vehicle delay approvals

export async function listDelays(q: { status?: string; q?: string; page?: number; limit?: number }) {
  const filter: any = { type: "VEHICLE_DELAY", delayDecision: { $in: ["PENDING", "APPROVED", "REJECTED"] }, $nor: [{ status: "CANCELLED", delayDecision: "PENDING" }] };
  if (q.status && ["PENDING", "APPROVED", "REJECTED"].includes(q.status)) filter.delayDecision = q.status;
  if (q.q?.trim()) {
    const rx = new RegExp(q.q.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    filter.$or = ["clientName", "trackupNumber", "pifNumber", "vehicleNo", "driverName"].map((k) => ({ [k]: rx }));
  }
  const limit = Math.min(Math.max(q.limit ?? 10, 1), 100);
  const page = Math.max(q.page ?? 1, 1);
  const [rows, total, pending] = await Promise.all([
    CampaignExtension.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    CampaignExtension.countDocuments(filter),
    CampaignExtension.countDocuments({ type: "VEHICLE_DELAY", status: "DELAY_PENDING" }),
  ]);
  return { items: rows.map(view), total, page, limit, pending };
}

export async function decideDelay(id: string, approve: boolean, input: unknown, username: string, now = new Date()) {
  if (!validId(id)) throw new AppError("Invalid request id", 400);
  const remarks = reasonText((input as any)?.remarks, approve ? "Remarks" : "Rejection reason", !approve);
  const r: any = await CampaignExtension.findOneAndUpdate(
    { _id: id, open: true, status: "DELAY_PENDING" },
    {
      $set: { status: approve ? "BUDGET_REQUIRED" : "DELAY_REJECTED", delayDecision: approve ? "APPROVED" : "REJECTED", delayRemarks: remarks, delayReviewedBy: username, delayReviewedAt: now, ...(approve ? {} : { closedBy: username, closedAt: now }) },
      ...(approve ? {} : { $unset: { open: 1 } }),
    },
    { returnDocument: "after" },
  ).lean();
  if (!r) throw new AppError("This vehicle delay was already decided or cancelled; refresh", 409);
  await notifyUsername(r.requestedBy, {
    type: approve ? "DELAY_APPROVED" : "DELAY_REJECTED", title: approve ? "Vehicle delay approved: add the budget" : "Vehicle delay rejected", workspace: r.projectType,
    message: `${r.clientName} · ${r.trackupNumber} · PIF ${r.pifNumber} · ${dmy(r.fromDate)} → ${dmy(r.toDate)}${remarks ? ` · ${remarks}` : ""}`,
    link: approve ? `/rbp/budget?vehicle=${r.trackingVehicle}` : "/rbp/expiring-campaigns", meta: { request: id }, dedupeKey: `DELAY_DECIDED:${id}`,
  });
  return view(r);
}

// ---------------------------------------------------------------- applying an approved extension

const NO_SCHEDULE = { expectedReleaseDate: null, expectedReleaseTime: null, nextAvailableDate: null, nextAvailableTime: null };

/** Moves the vehicle's hold to the new end date. Retried because the vehicle form or the scheduler may write at the same moment. */
async function moveVehicleHold(a: any, toDate: string, username: string, reason: string) {
  for (let i = 0; i < 3; i++) {
    const v: any = await Vehicle.findById(a.vehicle).lean();
    if (v?.availability?.status !== "IN_USE" || v.availability.project?.pifNumber !== a.pifNumber) return;
    const next = { ...v.availability, ...NO_SCHEDULE, nextAvailableAt: null, project: { ...v.availability.project, endDate: toDate } };
    const done = await Vehicle.updateOne({ _id: v._id, revision: v.revision, "availability.status": "IN_USE" }, { $set: { availability: next, updatedBy: username }, $inc: { revision: 1 } });
    if (!done.modifiedCount) continue;
    const rows = availabilityHistory(v.availability, next).map((r) => ({ ...r, vehicle: v._id, username, reason }));
    if (rows.length) await VehicleHistory.insertMany(rows);
    return;
  }
}

/** The vehicle was released automatically while the request was pending: take it (and its driver) back when both are still free. */
async function reopen(r: any, username: string, now: Date, reason: string): Promise<string> {
  const a: any = await VehicleAllotment.findOne({ trackingVehicle: r.trackingVehicle }).sort({ createdAt: -1, _id: -1 }).lean();
  const gone = "The vehicle was released meanwhile and is not free now; allot a vehicle again for the remaining days";
  if (a?.status !== "RELEASED" || a.updatedBy !== "SYSTEM" || r.toDate < istParts(now).date) return "The vehicle was already released";
  const v: any = await Vehicle.findById(a.vehicle).lean();
  if (unavailableReason(v, now)) return gone;
  const [tv, project, budget]: any[] = await Promise.all([TrackingVehicle.findById(r.trackingVehicle).lean(), TrackingProject.findById(r.project).lean(), Budget.findOne({ vehicle: r.trackingVehicle }).lean()]);
  const av = validateAvailability(availabilityInput(projectFromTracking(tv, project, budget), a.remarks ?? null, NO_SCHEDULE), false, now, null);
  if (av.errors.length || !av.data) return gone;
  const held: any = await reserveVehicle(v, av.data, username);
  if (!held || held === "CONFLICT") return gone;
  const open = { ...a, projectEnd: r.toDate, nextAvailableAt: null, expectedReleaseAt: null };
  const d: any = a.driver ? await Driver.findById(a.driver).lean() : null;
  const block = d && !driverUnavailableReason(d, now) && !(await VehicleAllotment.exists({ activeDriver: d._id }).setOptions({ allWorkspaces: true })) ? driverInUseBlock(open, a._id) : null;
  const reserved: any = block ? await reserveDriver(d, block, username, now) : null;
  let back: any = null;
  try {
    back = await VehicleAllotment.findOneAndUpdate(
      { _id: a._id, status: "RELEASED" },
      { $set: { status: "ACTIVE", projectEnd: r.toDate, nextAvailableAt: null, updatedBy: username, ...(reserved ? { activeDriver: d._id } : {}) }, $unset: { releasedAt: 1, releaseReason: 1, expectedReleaseAt: 1, completionConfirmedAt: 1, completionConfirmedBy: 1, ...(reserved ? { driverReleasedAt: 1 } : {}) } },
      { returnDocument: "after" },
    ).lean();
  } catch (e) {
    if ((e as { code?: number }).code !== 11000) throw e; // allotted again at the same moment
  }
  if (!back) {
    if (reserved) await restoreDriver(d._id, reserved.availability.revision, d.availability, username);
    await restoreVehicle(v._id, held.revision, v.availability, username);
    return gone;
  }
  const rows = availabilityHistory(v.availability, av.data).map((x) => ({ ...x, vehicle: v._id, username, reason }));
  if (rows.length) await VehicleHistory.insertMany(rows);
  if (!reserved) return "The vehicle is on road again; its driver is not free now, assign a driver";
  const drows = driverRows(d.availability, block, d._id, username, reason);
  if (drows.length) await DriverHistory.insertMany(drows);
  await logAllotment(a._id, "DRIVER_ASSIGNED", username, { driverId: String(d._id), driverNumber: d.driverNumber, driverName: d.driverName, vehicleNo: a.vehicleNo, trackupNumber: a.trackupNumber, assignedAt: now, later: true });
  return "The vehicle and driver are on road again";
}

/** RSOM approved the budget of this request: the new end date takes effect everywhere. Returns a note for RBP. Runs once. */
export async function applyExtension(id: string, username: string, now = new Date()): Promise<string | null> {
  const r: any = await CampaignExtension.findOneAndUpdate({ _id: id, open: true, status: "BUDGET_PENDING" }, { $set: { status: "APPROVED", closedBy: username, closedAt: now }, $unset: { open: 1 } }, { returnDocument: "after" }).lean();
  if (!r) return null;
  await TrackingVehicle.updateOne({ _id: r.trackingVehicle }, { $set: { extendedTo: r.toDate } });
  const reason = `${EXTENSION_LABEL[r.type as keyof typeof EXTENSION_LABEL]}: ${dmy(r.fromDate)} to ${dmy(r.toDate)}`;
  const upd: any = await VehicleAllotment.findOneAndUpdate(
    { trackingVehicle: r.trackingVehicle, status: { $in: CURRENT_ALLOTMENT } },
    { $set: { projectEnd: r.toDate, nextAvailableAt: null, updatedBy: username }, $unset: { expectedReleaseAt: 1, completionConfirmedAt: 1, completionConfirmedBy: 1 } }, { returnDocument: "after" },
  ).lean();
  let note: string | null = null;
  if (upd?.status === "ACTIVE") {
    await moveVehicleHold(upd, r.toDate, username, reason);
    await syncDriverSchedule(upd, username, now);
  } else if (!upd) note = await reopen(r, username, now, reason);
  await logAllotment(upd?._id ?? r.allotment, "EXTENDED", username, { extension: r.type, request: id, fromDate: r.fromDate, toDate: r.toDate, reason: r.reason ?? null, billing: r.billing ?? null, note });
  return `New end date ${dmy(r.toDate)}${note ? ` · ${note}` : ""}`;
}
