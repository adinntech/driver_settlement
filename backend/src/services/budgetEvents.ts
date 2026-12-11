/* eslint-disable @typescript-eslint/no-explicit-any */
import { BudgetEvent, type EventAction } from "../models/Approval.js";
import { BudgetVersion } from "../models/Budget.js";

export const statusOf = (b: { approvalStatus?: string | null }) => b.approvalStatus ?? "DRAFT";

/**
 * RSOM has approved a version of this budget. That version stays in force while a later revision is waiting for approval or
 * was rejected, until RSOM approves the newer one.
 */
export const hasApprovedVersion = (b: any): boolean => typeof b?.approvedVersion === "number";

/** The budget as RSOM last approved it: amounts, data and approval stamp of the approved version, never of a newer unapproved one. */
export async function approvedBudget<T>(budget: T): Promise<T> {
  const b: any = budget;
  if (!hasApprovedVersion(b) || b.approvedVersion === b.currentVersion) return budget;
  const [v, e]: any[] = await Promise.all([
    BudgetVersion.findOne({ budget: b._id, version: b.approvedVersion }).lean(),
    BudgetEvent.findOne({ budget: b._id, version: b.approvedVersion, action: "APPROVED" }).lean(),
  ]);
  return { ...b, total: v?.total, data: v?.data, approvalStatus: "APPROVED", reviewedBy: e?.username, reviewedAt: e?.createdAt };
}

export async function recordEvent(
  budgetId: unknown, version: number, action: EventAction, username: string, role: string, details: unknown = null,
) {
  try {
    await BudgetEvent.create({ budget: budgetId, version, action, username, role, details });
  } catch (e) {
    if ((e as { code?: number })?.code !== 11000) throw e; // already recorded
  }
}
