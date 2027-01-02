/* eslint-disable @typescript-eslint/no-explicit-any */
import { withExtension } from "../utils/campaignEnd.js";
import { autoRevisionReason, extensionForBudget, linkBudget } from "./campaignExtension.core.js";
import { randomInt } from "node:crypto";
import { Budget, BudgetVersion } from "../models/Budget.js";
import { VehicleAllotment } from "../models/VehicleAllotment.js";
import { TrackingVehicle } from "../models/TrackingVehicle.js";
import { TrackingProject } from "../models/TrackingProject.js";
import { budgetTotal, diffBudget, missingBudgetFields, rateSourceOf, toStored, validateBudget, type BudgetInput } from "../validators/budget.validator.js";
import { tollDirectory } from "./toll.service.js";
import { announceSelfCorrection } from "./approval.service.js";
import { recordEvent, statusOf } from "./budgetEvents.js";
import { buildActivity } from "./budgetActivity.js";
import { AppError } from "../utils/AppError.js";
import { kmAllowanceOf } from "../utils/kmAllowance.js";
import { vehicleLocationText } from "../utils/vehicleLocation.js";

const isDup = (e: unknown) => (e as { code?: number })?.code === 11000;
const validId = (id: string) => /^[a-f0-9]{24}$/i.test(id);

/** Read-only context shown on the budget form, taken from the original RSOP entry. */
export function buildContext(
  project: { projectType: string; clientName: string; details?: Record<string, any> },
  vehicle: { trackupNumber: string; pifNumber: string; vehicleIndex: number; vehicleType?: string | null; reportingLocation?: string | null },
) {
  const d = project.details ?? {};
  const roadshow = project.projectType === "ROADSHOW";
  return {
    projectType: project.projectType,
    client: project.clientName,
    jobSheetNumber: roadshow ? null : vehicle.trackupNumber,
    paSystem: roadshow ? (d.paSystem ?? null) : null,
    sundayHalt: roadshow ? d.sundayHalt === "YES" : false,
    // this vehicle's own reporting location (older vehicles: the project's, as before); toLocation is what the budget's To field must hold
    location: vehicleLocationText(vehicle, project) ?? "",
    toLocation: vehicle.reportingLocation?.trim() || null,
    campaignFrom: roadshow ? d.startDate : d.fromDate,
    campaignTo: roadshow ? d.endDate : d.toDate,
    reportingDate: roadshow ? d.reportingDate : null, // Roadshow only
    numberOfDays: roadshow ? d.numberOfDays : d.totalDaysOfWork,
    km: kmAllowanceOf(project.projectType, d), // RoadShow KM allotment incl. the one-time Extra KM pool (null for signage)
    trackupNumber: vehicle.trackupNumber,
    pifNumber: vehicle.pifNumber,
    vehicleIndex: vehicle.vehicleIndex,
    vehicleType: vehicle.vehicleType ?? null,
  };
}

/** `ext`: the open extension this budget is raised for; its new end date is the campaign end the budget is written against. */
async function contextFor(vehicleId: string, ext?: { toDate: string } | null) {
  if (!validId(vehicleId)) throw new AppError("Invalid vehicle id", 400);
  const vehicle = await TrackingVehicle.findById(vehicleId).lean();
  if (!vehicle) throw new AppError("Tracking vehicle not found", 404);
  const project = await TrackingProject.findById(vehicle.project).lean();
  if (!project) throw new AppError("Tracking request not found", 404);
  return { vehicle, project, context: buildContext(withExtension(project, ext ? { extendedTo: ext.toDate } : vehicle), vehicle) };
}

/**
 * Toll rows linked to a directory plaza are re-read from the server's copy of the directory, so the stored plaza details and
 * the "fetched" rate never come from the browser. When the directory is unavailable the row is kept but marked unverified.
 */
async function verifyTollPlazas(data: BudgetInput) {
  for (const t of data.tolls) {
    if (!t.plaza) continue;
    const hit = await tollDirectory().find(t.plaza.id, t.plaza.vehicleClass);
    if (!hit) {
      t.plaza.verified = false;
      continue;
    }
    const r = hit.result;
    const fetched = t.plaza.journey === "RETURN" ? r.rate.return : r.rate.single;
    Object.assign(t.plaza, {
      name: r.name, state: r.state, nh: r.nh, source: hit.source.name, sourceType: r.sourceType, confidence: r.confidence,
      fetchedRate: fetched, rateStatus: fetched === null ? "UNAVAILABLE" : r.rate.status, rateEffectiveDate: r.rateEffectiveDate,
      datasetUpdated: hit.source.datasetUpdated, verified: true,
    });
    t.rateSource = rateSourceOf(t.rate, fetched);
  }
}

/**
 * A budget the target vehicle can start from: same project (Project Code of the same type, which may span several requests),
 * same vehicle type, not rejected, current form layout. Of several, the one updated last. Read-only: the new budget is
 * created for the target vehicle like any other.
 */
async function suggestBudget(vehicle: any, project: any) {
  const type = vehicle.vehicleTypeCode ? { vehicleTypeCode: vehicle.vehicleTypeCode } : vehicle.vehicleType ? { vehicleType: vehicle.vehicleType } : null;
  if (!type) return null;
  const projects = project.projectCode
    ? await TrackingProject.find({ projectType: project.projectType, projectCode: project.projectCode }).distinct("_id")
    : [project._id];
  const others = await TrackingVehicle.find({ project: { $in: projects }, _id: { $ne: vehicle._id }, ...type }).lean();
  if (!others.length) return null;
  const source: any = await Budget.findOne({ vehicle: { $in: others.map((o: any) => o._id) }, approvalStatus: { $ne: "REJECTED" }, "data.schemaVersion": 2 })
    .sort({ updatedAt: -1, _id: -1 })
    .lean();
  if (!source) return null;
  const from: any = others.find((o: any) => String(o._id) === String(source.vehicle));
  const allotment: any = await VehicleAllotment.findOne({ trackingVehicle: from._id, status: "ACTIVE" }).select("vehicleNo").lean();
  return {
    budgetNumber: source.budgetNumber as string, status: statusOf(source), total: source.total as number, updatedAt: source.updatedAt as Date, data: source.data,
    pifNumber: from.pifNumber as string, trackupNumber: from.trackupNumber as string, vehicleType: (from.vehicleType ?? null) as string | null,
    vehicleIndex: from.vehicleIndex as number, vehicleNo: (allotment?.vehicleNo ?? null) as string | null,
  };
}

export async function getVehicleBudget(vehicleId: string) {
  const ext = validId(vehicleId) ? await extensionForBudget(vehicleId) : null;
  const { vehicle, project, context } = await contextFor(vehicleId, ext);
  const budget = await Budget.findOne({ vehicle: vehicleId }).lean();
  const activity = budget ? await buildActivity(budget) : null;
  const suggestion = budget ? null : await suggestBudget(vehicle, project);
  return { context, budget, activity, suggestion, extension: ext };
}

/** Rejected budgets whose current rejection RBP has not opened. One per budget, however often it was rejected. */
export async function countUnviewedRejections() {
  const count = await Budget.countDocuments({ approvalStatus: "REJECTED", $expr: { $ne: ["$rejectionViewedVersion", "$rejectedVersion"] } });
  return { count };
}

/** RBP opened the details of this rejection. Safe to repeat; a stale version marks nothing. */
export async function markRejectionViewed(budgetId: string, version: unknown) {
  if (!validId(budgetId)) throw new AppError("Invalid budget id", 400);
  const n = Number(version);
  if (!Number.isInteger(n) || n < 1) throw new AppError("Invalid budget version", 400);
  // timestamps: false, because viewing is not an edit of the budget
  await Budget.updateOne({ _id: budgetId, approvalStatus: "REJECTED", rejectedVersion: n }, { $set: { rejectionViewedVersion: n } }, { timestamps: false });
  return countUnviewedRejections();
}

export async function createBudget(vehicleId: string, input: unknown, username: string, on?: Date) {
  const { vehicle, project, context } = await contextFor(vehicleId);
  const v = validateBudget(input, { campaignFrom: context.campaignFrom, campaignTo: context.campaignTo });
  if (context.toLocation) v.data.toLocation = context.toLocation; // the vehicle's reporting location, never taken from the browser
  v.errors.push(...missingBudgetFields(input, v.data));
  if (v.errors.length) throw new AppError(v.errors.join("; "), 400);
  await verifyTollPlazas(v.data);
  const total = budgetTotal(v.data);

  for (let i = 0; i < 20; i++) {
    const budgetNumber = `BUD-${randomInt(100000, 999999)}`;
    try {
      const budget = await Budget.create({
        budgetNumber,
        vehicle: vehicle._id,
        project: project._id,
        data: toStored(v.data),
        total,
        currentVersion: 1,
        createdBy: username,
        updatedBy: username,
        approvalStatus: "DRAFT",
      });
      await BudgetVersion.create({
        budget: budget._id,
        version: 1,
        data: toStored(v.data),
        total,
        changes: [],
        updatedBy: username,
        preparedOn: on,
      });
      await TrackingVehicle.updateOne({ _id: vehicle._id }, { budgetStatus: "CREATED" });
      await recordEvent(budget._id, 1, "CREATED", username, "RBP", { total, businessOn: on });
      return { context, budget: budget.toObject() };
    } catch (e) {
      if (!isDup(e)) throw e;
      // vehicle unique index => a budget already exists; otherwise budgetNumber collided, retry.
      if (await Budget.exists({ vehicle: vehicle._id }))
        throw new AppError("A budget already exists for this vehicle", 409);
    }
  }
  throw new AppError("Could not allocate a budget number", 500);
}

export async function updateBudget(budgetId: string, input: unknown, username: string, on?: Date) {
  if (!validId(budgetId)) throw new AppError("Invalid budget id", 400);
  const existing = await Budget.findById(budgetId);
  if (!existing) throw new AppError("Budget not found", 404);
  const st = statusOf(existing);
  // Self-correction: RBP fixes a first submission before RSOM reviews it. It is saved and resubmitted in one step, once.
  const body = (input ?? {}) as { selfCorrection?: unknown; revisionReason?: unknown; baseVersion?: unknown };
  // Revising an approved budget: saved as a new version and sent to RSOM at once. The approved version stays in force meanwhile.
  const revising = st === "APPROVED";
  // The version the editor started from; a newer one means someone else saved first.
  if ((revising || body.baseVersion !== undefined) && body.baseVersion !== existing.currentVersion)
    throw new AppError("Budget was modified by someone else; reload and retry", 409);
  const correcting = body.selfCorrection === true;
  if (st === "PENDING" && (!correcting || existing.rejectedVersion || existing.selfRevisedVersion || existing.approvedVersion))
    throw new AppError("This budget is waiting for approval and cannot be edited", 409);
  if (st !== "PENDING" && correcting) throw new AppError("This budget is no longer waiting for approval; reload", 409);
  const ext = await extensionForBudget(String(existing.vehicle));
  const extending = !!ext && !correcting; // this version carries the extra amount of a Campaign Extend / Vehicle Delay
  const typed = (correcting || revising) && typeof body.revisionReason === "string" ? body.revisionReason.trim() : "";
  const revisionReason = extending ? autoRevisionReason(ext, typed) : typed;
  if ((correcting || revising) && !revisionReason) throw new AppError("Enter the reason for revision", 400);
  if (revisionReason.length > 1000) throw new AppError("Revision reason is too long", 400);
  const { context } = await contextFor(String(existing.vehicle), ext);
  const v = validateBudget(input, {
    campaignFrom: context.campaignFrom,
    campaignTo: context.campaignTo,
    previous: { onRoadDate: (existing.data as Record<string, unknown> | undefined)?.onRoadDate, completionDate: (existing.data as Record<string, unknown> | undefined)?.completionDate },
  });
  if (context.toLocation) v.data.toLocation = context.toLocation;
  v.errors.push(...missingBudgetFields(input, v.data));
  if (v.errors.length) throw new AppError(v.errors.join("; "), 400);
  await verifyTollPlazas(v.data);

  const changes = diffBudget(existing.data as Record<string, unknown>, v.data);
  // an extension without any extra amount is still sent to RSOM: the new end date is what is approved
  if (changes.length === 0 && !(extending && String((existing as any).extension?.request ?? "") !== ext._id)) throw new AppError("No changes to save", 400);

  const total = budgetTotal(v.data);
  const nextVersion = existing.currentVersion + 1;
  // Optimistic lock: only one concurrent editor can move from version N to N+1.
  const updated = await Budget.findOneAndUpdate(
    // The status must still be the one checked above, so an edit can never slip past a submit / approve / reject made meanwhile.
    {
      _id: budgetId, currentVersion: existing.currentVersion, approvalStatus: st === "DRAFT" ? { $in: [null, "DRAFT"] } : st,
      ...(correcting ? { rejectedVersion: null, selfRevisedVersion: null } : {}),
    },
    {
      data: toStored(v.data), total, currentVersion: nextVersion, updatedBy: username, preparedOn: on,
      ...(extending ? { extension: { request: ext._id, type: ext.type, fromDate: ext.fromDate, toDate: ext.toDate, billing: ext.billing } } : {}),
      ...(correcting || revising ? { submittedVersion: nextVersion, submittedBy: username, submittedAt: new Date(), submittedOn: on } : {}),
      $unset: { ...(correcting || revising ? { resubmissionComment: 1 } : {}), ...(extending || correcting ? {} : { extension: 1 }) },
      ...(correcting ? { selfRevisedVersion: nextVersion } : {}),
      ...(revising ? { approvalStatus: "PENDING" } : {}),
    },
    { new: true },
  );
  if (!updated) throw new AppError("Budget was modified by someone else; reload and retry", 409);
  await BudgetVersion.create({
    budget: budgetId,
    version: nextVersion,
    data: toStored(v.data),
    total,
    changes,
    updatedBy: username,
    preparedOn: on,
    ...(revisionReason ? { revisionReason } : {}),
  });
  await recordEvent(budgetId, nextVersion, "UPDATED", username, "RBP", {
    total, businessOn: on, changedFields: changes.map((c) => c.field), ...(revisionReason ? { revisionReason } : {}),
  });
  if (extending && revising) await linkBudget(ext._id, nextVersion);
  if (correcting || revising) await announceSelfCorrection(updated.toObject(), username, revisionReason, on);
  return updated.toObject();
}

/** Oldest first by default (existing contract); `desc` returns the latest version first. */
export async function listVersions(budgetId: string, desc = false) {
  if (!validId(budgetId)) throw new AppError("Invalid budget id", 400);
  if (!(await Budget.exists({ _id: budgetId }))) throw new AppError("Budget not found", 404);
  return BudgetVersion.find({ budget: budgetId }).sort(desc ? { createdAt: -1, version: -1 } : { version: 1 }).lean();
}

export async function getVersion(budgetId: string, version: number) {
  if (!validId(budgetId)) throw new AppError("Invalid budget id", 400);
  if (!(await Budget.exists({ _id: budgetId }))) throw new AppError("Budget not found", 404);
  const v = await BudgetVersion.findOne({ budget: budgetId, version }).lean();
  if (!v) throw new AppError("Version not found", 404);
  return v;
}
