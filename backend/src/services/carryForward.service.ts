/* eslint-disable @typescript-eslint/no-explicit-any */
import { SettlementPayment } from "../models/SettlementPayment.js";
import { SuspenseCarryForward } from "../models/SuspenseCarryForward.js";
import { TrackingProject } from "../models/TrackingProject.js";
import { AppError } from "../utils/AppError.js";
import { ioclSaved } from "./iocl.service.js";
import { suspenseFor } from "./paymentDetailsPdf.service.js";
import { projectContext } from "./rsa.service.js";
import { withLock } from "./settlement.service.js";
import { claimsOf, isHistoricalSource } from "./suspenseLedger.js";

const SAFE_TEXT = /^[^<>\p{Cc}]+$/u;
const locked = <T>(tvId: string, driver: string, fn: () => Promise<T>) => withLock(`FINAL:${driver}`, () => withLock(`DAILY:${tvId}:${driver}`, fn));

const shape = (m: any, claims: Awaited<ReturnType<typeof claimsOf>>) => {
  const c = claims.get(String(m._id));
  return {
    _id: String(m._id), status: m.status, amount: m.amount, recovered: (c?.paise ?? 0) / 100, outstanding: m.status === "ACTIVE" ? (Math.round(m.amount * 100) - (c?.paise ?? 0)) / 100 : 0,
    recoveredBy: c?.by ?? [], pifNumber: m.pifNumber, vehicleNo: m.vehicleNo, driverNumber: m.driverNumber, driverName: m.driverName,
    markedBy: m.markedBy, markedAt: m.markedAt, cancelledBy: m.cancelledBy ?? null, cancelledAt: m.cancelledAt ?? null, cancelReason: m.cancelReason ?? null,
  };
};

/** Every mark of this project vehicle's driver (the cancelled ones too), newest first. */
export async function carryForwardsOf(tvId: string) {
  const driver = String((await projectContext(tvId))._raw.driver);
  const [rows, claims]: any[] = await Promise.all([SuspenseCarryForward.find({ trackingVehicle: tvId, driver }).sort({ markedAt: -1 }).lean(), claimsOf(driver)]);
  return rows.map((m: any) => shape(m, claims));
}

export async function markCarryForward(tvId: string, username: string, role: string, now = new Date()) {
  if (role !== "RSA") throw new AppError("Only RSA can carry suspense forward", 403);
  const ctx = await projectContext(tvId);
  const driver = String(ctx._raw.driver);
  const proj: any = await TrackingProject.findById(ctx._raw.project).lean();
  const from = (proj?.projectType === "ROADSHOW" ? proj?.details?.startDate : proj?.details?.fromDate) ?? null;
  return locked(tvId, driver, async () => {
    if (!(await isHistoricalSource(tvId, driver))) throw new AppError("Only a historical project (Historical allotment or submitted Previous Data) can be carried forward", 409);
    if (await SuspenseCarryForward.exists({ trackingVehicle: tvId, driver, status: "ACTIVE" })) throw new AppError("This suspense is already marked for carry forward", 409);
    const final: any = await SettlementPayment.findOne({ category: "FINAL", trackingVehicle: tvId, driver }).select("paymentNumber status").lean();
    if (final) throw new AppError(`Final settlement ${final.paymentNumber} (${String(final.status).toLowerCase()}) exists for this driver on this vehicle; carry forward is not possible`, 409);
    const unpaid: any = await SettlementPayment.findOne({
      category: "DAILY", trackingVehicle: tvId, driver,
      $or: [{ status: "PENDING" }, { status: { $in: ["APPROVED", "COMPLETED"] }, "completion.paymentDate": { $not: /\S/ } }],
    }).select("paymentNumber").lean();
    if (unpaid) throw new AppError(`Daily payment ${unpaid.paymentNumber} is not paid yet; complete or reject it first`, 409);
    const { total, advances } = await suspenseFor(tvId, driver, from, await ioclSaved([])); // IOCL fuel is no debt: its expense is given only on a settlement
    if (!(total > 0)) throw new AppError("There is no suspense amount to carry forward", 409);
    const doc: any = await SuspenseCarryForward.create({
      project: ctx._raw.project, trackingVehicle: tvId, allotment: ctx._raw.allotment, vehicle: ctx._raw.vehicle, driver,
      trackupNumber: ctx.trackupNumber, pifNumber: ctx.pifNumber, vehicleNo: ctx.vehicle.vehicleNo, driverNumber: ctx.driver.driverNumber, driverName: ctx.driver.driverName,
      amount: total, advances, markedBy: username, markedAt: now,
    });
    return shape(doc.toObject(), new Map());
  });
}

/** Undoes a mark, with the reason, only while no Final Settlement has taken anything from it. The record stays. */
export async function cancelCarryForward(id: string, reason: unknown, username: string, role: string, now = new Date()) {
  if (role !== "RSA") throw new AppError("Only RSA can cancel a carry forward", 403);
  if (!/^[a-f0-9]{24}$/i.test(id)) throw new AppError("Invalid carry forward id", 400);
  const why = typeof reason === "string" ? reason.trim() : "";
  if (why.length < 3 || why.length > 500 || !SAFE_TEXT.test(why)) throw new AppError("Enter the reason for cancelling (3 to 500 characters)", 400);
  const m: any = await SuspenseCarryForward.findById(id).lean();
  if (!m) throw new AppError("Carry forward not found", 404);
  return locked(String(m.trackingVehicle), String(m.driver), async () => {
    const claims = await claimsOf(String(m.driver));
    const c = claims.get(id);
    if (c) throw new AppError(`This carry forward is already recovered on ${c.by.map((b) => b.paymentNumber).join(", ")}; it cannot be cancelled`, 409);
    const u: any = await SuspenseCarryForward.findOneAndUpdate({ _id: id, status: "ACTIVE" }, { $set: { status: "CANCELLED", cancelledBy: username, cancelledAt: now, cancelReason: why } }, { returnDocument: "after" }).lean();
    if (!u) throw new AppError("This carry forward is already cancelled", 409);
    return shape(u, claims);
  });
}
