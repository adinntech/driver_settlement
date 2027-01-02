/* eslint-disable @typescript-eslint/no-explicit-any */
import { CampaignExtension, type ExtensionType } from "../models/CampaignExtension.js";
import { SettlementPayment } from "../models/SettlementPayment.js";
import { AppError } from "../utils/AppError.js";

/** The link between an extension request and the budget raised for it. No import of the budget / allotment services (no import cycle). */
export const EXTENSION_LABEL: Record<ExtensionType, string> = { CAMPAIGN_EXTENDED: "CAMPAIGN EXTENDED", VEHICLE_DELAY: "VEHICLE DELAY" };
const dmy = (s: string) => s.split("-").reverse().join("-");

export interface BudgetExtension { _id: string; type: ExtensionType; status: string; fromDate: string; toDate: string; billing: string | null; reason: string | null; bdName: string | null }

/** The open request of a project vehicle that is at its budget step. Null = its budget is an ordinary one. */
export async function extensionForBudget(trackingVehicle: string): Promise<BudgetExtension | null> {
  const r: any = await CampaignExtension.findOne({ trackingVehicle, open: true, status: { $in: ["BUDGET_REQUIRED", "BUDGET_PENDING", "BUDGET_REJECTED"] } }).lean();
  return r ? { _id: String(r._id), type: r.type, status: r.status, fromDate: r.fromDate, toDate: r.toDate, billing: r.billing ?? null, reason: r.reason ?? null, bdName: r.bd?.name ?? null } : null;
}

/** What RSOM and the version history show as the reason of the revision. */
export function autoRevisionReason(x: BudgetExtension, typed: string): string {
  const what = x.type === "CAMPAIGN_EXTENDED" ? (x.billing === "FOC" ? "FOC" : "Billable") : x.reason;
  return [EXTENSION_LABEL[x.type], `${dmy(x.fromDate)} to ${dmy(x.toDate)}`, what, typed].filter(Boolean).join(" · ");
}

export const linkBudget = (id: unknown, budgetVersion: number) =>
  CampaignExtension.updateOne({ _id: id, open: true, status: { $in: ["BUDGET_REQUIRED", "BUDGET_REJECTED"] } }, { $set: { status: "BUDGET_PENDING", budgetVersion } });

export const rejectLinkedBudget = (id: unknown) => CampaignExtension.updateOne({ _id: id, open: true, status: "BUDGET_PENDING" }, { $set: { status: "BUDGET_REJECTED" } });

/** A driver who is already finally settled was settled on the old dates: their campaign can no longer be moved. */
export async function assertNotSettled(trackingVehicle: unknown, driver: unknown): Promise<void> {
  if (await SettlementPayment.exists({ trackingVehicle, driver, category: "FINAL", status: { $ne: "REJECTED" } }).setOptions({ withDeleted: true }))
    throw new AppError("The Final Settlement of this vehicle and driver is already created, so the end date cannot be moved", 409);
}

/** Before RSOM approves the budget of an extension. */
export async function assertExtensionApplies(id: unknown): Promise<void> {
  const r: any = await CampaignExtension.findById(id).lean();
  if (!r?.open) return; // decided or cancelled: an ordinary budget approval
  const { VehicleAllotment } = await import("../models/VehicleAllotment.js");
  const a: any = await VehicleAllotment.findOne({ trackingVehicle: r.trackingVehicle }).sort({ createdAt: -1, _id: -1 }).select("driver").lean();
  if (a?.driver) await assertNotSettled(r.trackingVehicle, a.driver);
}
