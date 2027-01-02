/* eslint-disable @typescript-eslint/no-explicit-any */
import { Budget } from "../models/Budget.js";
import { Clearance } from "../models/Clearance.js";
import { hiddenProjectIds } from "../models/DeletedProject.js";
import { CURRENT_ALLOTMENT } from "./allotment.core.js";
import { SettlementPayment } from "../models/SettlementPayment.js";
import { Vehicle } from "../models/Vehicle.js";
import { TrackingProject } from "../models/TrackingProject.js";
import { TrackingVehicle } from "../models/TrackingVehicle.js";
import { CAMPAIGN_END_EXPR } from "../utils/campaignEnd.js";
import { vehicleLocation } from "../utils/vehicleLocation.js";
import { VehicleAllotment } from "../models/VehicleAllotment.js";

/**
 * On Road Vehicles (RBP + RSA): project vehicles whose vehicle and driver were RSA-approved AND delivered, and whose delivered
 * allotment is still the active one (released / replaced vehicles are no longer on road).
 * HISTORICAL allotments (with an RSOM-approved budget and a driver, the same rule as payment entry) are listed too: they are
 * past records that are never cleared or delivered, and this is where their payments are entered and seen. Read-only: daily payments are entered
 * through the existing settlement endpoints, with their existing permissions and rules.
 */
export interface OnRoadQuery { q?: string; projectType?: string; project?: string; vehicleNo?: string; driver?: string; location?: string; from?: string; to?: string; ended?: boolean }
const YMD = /^\d{4}-\d{2}-\d{2}$/;

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Of the live (not historical) rows' vehicles: how many are actually IN_USE. A vehicle is counted once. */
const vehiclesInUse = (ids: unknown[]): Promise<number> => Vehicle.countDocuments({ _id: { $in: ids }, "availability.status": "IN_USE" });

/**
 * Every matching vehicle, never a page (the list and the Excel export alike). Vehicles whose Final Settlement has been created for the current
 * driver are left out of `items` (they are in Final Settlement), but still count in `vehiclesInUse`; `finalSettled` says how many are hidden.
 * Vehicles whose campaign has ended are left out too (`campaignEnded`), unless asked for with `ended`: only running campaigns take daily
 * payments here. A halted campaign stays listed, because it is resumed from this list.
 */
export async function listOnRoadVehicles(q: OnRoadQuery, now = new Date()) {
  const and: any[] = [];
  // a vehicle's location: its own reporting location, else (older vehicles) the Signage request's single location
  const location = (rx: RegExp) => ({ $or: [{ "tv.reportingLocation": rx },
    { $and: [{ $or: [{ "tv.reportingLocation": { $exists: false } }, { "tv.reportingLocation": null }, { "tv.reportingLocation": "" }] }, { "proj.projectType": "SIGNAGE", "proj.details.location": rx }] }] });
  const rxOf = (v?: string) => (v?.trim() ? new RegExp(esc(v.trim()), "i") : null);
  if (q.q?.trim()) {
    const rx = new RegExp(esc(q.q.trim()), "i");
    and.push({ $or: [{ trackupNumber: rx }, { pifNumber: rx }, { clientName: rx }, { vehicleNo: rx }, { driverName: rx }, { driverNumber: rx }, { projectName: rx }, location(rx)] });
  }
  const [project, vehicle, driver, loc] = [rxOf(q.project), rxOf(q.vehicleNo), rxOf(q.driver), rxOf(q.location)];
  if (project) and.push({ $or: [{ "proj.projectCode": project }, { projectName: project }, { clientName: project }] });
  if (vehicle) and.push({ vehicleNo: vehicle });
  if (driver) and.push({ $or: [{ driverName: driver }, { driverNumber: driver }] });
  if (loc) and.push(location(loc));
  // campaign dates overlapping [from, to]
  if (q.from && YMD.test(q.from)) and.push({ campTo: { $gte: q.from } });
  if (q.to && YMD.test(q.to)) and.push({ campFrom: { $lte: q.to } });
  if (q.projectType && ["ROADSHOW", "SIGNAGE"].includes(q.projectType)) and.push({ projectType: q.projectType });
  // the root hook of hideDeleted does not reach inside $unionWith
  const hidden = await hiddenProjectIds();
  const historical: any[] = [
    { $match: { status: "HISTORICAL", driver: { $type: "objectId" }, project: { $nin: hidden } } },
    { $lookup: { from: Budget.collection.name, localField: "trackingVehicle", foreignField: "vehicle", as: "budget" } },
    { $match: { "budget.approvedVersion": { $type: "number" } } },
    // one already delivered through the normal flow is listed once, by its clearance
    { $lookup: { from: Clearance.collection.name, let: { a: "$_id" }, pipeline: [{ $match: { status: "APPROVED", deliveryStatus: "DELIVERED", $expr: { $eq: ["$allotment", "$$a"] } } }], as: "delivered" } },
    { $match: { delivered: { $size: 0 } } },
    { $addFields: { allotment: "$_id" } },
    { $unset: ["budget", "delivered", "deliveredAt", "deliveredOn", "deliveredBy"] },
  ];
  const pipeline: any[] = [
    { $match: { status: "APPROVED", deliveryStatus: "DELIVERED" } },
    { $lookup: { from: VehicleAllotment.collection.name, localField: "allotment", foreignField: "_id", as: "a" } },
    { $unwind: "$a" },
    { $match: { "a.status": { $in: CURRENT_ALLOTMENT } } }, // still on road (or a historical entry): not released or replaced
    { $unionWith: { coll: VehicleAllotment.collection.name, pipeline: historical } },
    { $addFields: { historical: { $or: [{ $eq: ["$status", "HISTORICAL"] }, { $eq: ["$a.status", "HISTORICAL"] }] } } },
    { $lookup: { from: TrackingProject.collection.name, localField: "project", foreignField: "_id", as: "proj" } },
    { $unwind: { path: "$proj", preserveNullAndEmptyArrays: true } },
    // the vehicle's own reporting location (older vehicles have none: read through vehicleLocation below)
    { $lookup: { from: TrackingVehicle.collection.name, localField: "trackingVehicle", foreignField: "_id", pipeline: [{ $project: { reportingLocation: 1, extendedTo: 1 } }], as: "tv" } },
    { $addFields: { tv: { $arrayElemAt: ["$tv", 0] } } },
    { $addFields: {
      campFrom: { $cond: [{ $eq: ["$proj.projectType", "ROADSHOW"] }, "$proj.details.startDate", "$proj.details.fromDate"] },
      campTo: CAMPAIGN_END_EXPR,
    } },
    ...(and.length ? [{ $match: { $and: and } }] : []),
    {
      $lookup: {
        from: SettlementPayment.collection.name, let: { tv: "$trackingVehicle" },
        pipeline: [
          { $match: { $expr: { $and: [{ $eq: ["$trackingVehicle", "$$tv"] }, { $eq: ["$category", "DAILY"] }] } } },
          { $group: { _id: null, count: { $sum: 1 }, pending: { $sum: { $cond: [{ $eq: ["$status", "PENDING"] }, 1, 0] } }, rejected: { $sum: { $cond: [{ $eq: ["$status", "REJECTED"] }, 1, 0] } }, lastTo: { $max: "$toDate" } } },
        ],
        as: "pay",
      },
    },
    {
      $lookup: {
        from: SettlementPayment.collection.name, let: { tv: "$trackingVehicle" },
        pipeline: [{ $match: { $expr: { $and: [{ $eq: ["$trackingVehicle", "$$tv"] }, { $eq: ["$category", "FINAL"] }] } } }, { $sort: { submittedAt: -1 } }, { $limit: 10 }, { $project: { paymentNumber: 1, status: 1, driverName: 1 } }],
        as: "final",
      },
    },
    {
      $lookup: {
        from: SettlementPayment.collection.name, let: { tv: "$trackingVehicle", d: "$driver" },
        pipeline: [{ $match: { $expr: { $and: [{ $eq: ["$trackingVehicle", "$$tv"] }, { $eq: ["$category", "FINAL"] }, { $eq: ["$driver", "$$d"] }] } } }, { $limit: 1 }, { $project: { _id: 1 } }],
        as: "mine",
      },
    },
    { $addFields: { settled: { $gt: [{ $size: "$mine" }, 0] } } },
    { $addFields: { deliveredSort: { $ifNull: ["$deliveredOn", "$deliveredAt"] } } },
    { $sort: { deliveredSort: -1, _id: -1 } },
  ];
  // not faceted: a $facet result is one document, limited to 16 MB
  const rows: any[] = await Clearance.aggregate(pipeline);
  // Total Vehicles In Use counts every matching live vehicle, the final-settled ones too
  const vehiclesInUseCount = await vehiclesInUse(rows.filter((x) => !x.historical).map((x) => x.vehicle));
  const today = new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
  // an extension moves the allotment's end date, not the project's
  const endOf = (x: any): string | null => [x.campTo, x.a?.projectEnd ?? x.projectEnd].filter((v) => typeof v === "string" && YMD.test(v)).sort().pop() ?? null;
  const hasEnded = (x: any) => (x.a?.campaignState ?? x.campaignState) !== "HALTED" && !!endOf(x) && endOf(x)! < today;
  const unsettled = rows.filter((x) => !x.settled);
  const docs = q.ended ? unsettled : unsettled.filter((x) => !hasEnded(x));
  const road = (x: any) => x.proj?.projectType === "ROADSHOW";
  const finalOf = (x: any) => (x.final?.[0] ? { paymentNumber: x.final[0].paymentNumber, status: x.final[0].status } : null);
  const items = docs.map((x: any) => {
    const pay = x.pay?.[0];
    return {
      clearanceId: String(x._id), historical: !!x.historical, campaignState: (x.a?.campaignState ?? x.campaignState ?? "ACTIVE") as "ACTIVE" | "HALTED", finalSettlement: finalOf(x), finalSettlements: (x.final ?? []).map((p: any) => ({ paymentNumber: p.paymentNumber, status: p.status, driverName: p.driverName ?? null })), trackingVehicle: String(x.trackingVehicle), allotment: String(x.allotment),
      trackupNumber: x.trackupNumber, pifNumber: x.pifNumber, projectType: x.proj?.projectType ?? x.projectType ?? null,
      toLocation: vehicleLocation(x.tv, x.proj), clientName: x.clientName ?? x.proj?.clientName ?? null, projectName: x.projectName ?? null, vehicleNo: x.vehicleNo ?? null, requestedVehicleType: x.a?.requestedVehicleType ?? x.requestedVehicleType ?? null,
      driverNumber: x.driverNumber ?? null, driverName: x.driverName ?? null,
      campaignFromDate: (road(x) ? x.proj?.details?.startDate : x.proj?.details?.fromDate) ?? null,
      campaignToDate: x.campTo ?? null, completionConfirmed: !!(x.a?.completionConfirmedAt ?? x.completionConfirmedAt),
      deliveredOn: x.deliveredOn ?? null, deliveredAt: x.deliveredAt ?? null, deliveredBy: x.deliveredBy ?? null,
      dailyPayments: { count: pay?.count ?? 0, pending: pay?.pending ?? 0, rejected: pay?.rejected ?? 0, lastPaidUpTo: pay?.lastTo ?? null },
    };
  });
  return { items, total: items.length, finalSettled: rows.length - unsettled.length, campaignEnded: unsettled.filter(hasEnded).length, vehiclesInUse: vehiclesInUseCount };
}
