/* eslint-disable @typescript-eslint/no-explicit-any */
import { BudgetEvent } from "../models/Approval.js";
import { Budget, BudgetVersion } from "../models/Budget.js";
import { SettlementPayment } from "../models/SettlementPayment.js";

export interface BudgetComparison {
  proposedBudget: number | null; // RBP's first submission to RSOM
  allottedBudget: number | null; // the version RSOM approved
  previousDailyPayments: number;
  gross: number | null;
  totalCampaignCost: number | null;
  difference: number | null; // allotted - total cost: negative = exceeded
  status: "WITHIN" | "EXCEEDED" | "UNAVAILABLE";
}

const paise = (n: number) => Math.round(n * 100);
const known = (n: unknown): number | null => (typeof n === "number" && Number.isFinite(n) ? n : null);

/** A missing value stays missing: it is never treated as zero. */
export function compareBudget(v: { proposedBudget: unknown; allottedBudget: unknown; gross: unknown; dailyAmounts: number[] }): BudgetComparison {
  const allottedBudget = known(v.allottedBudget);
  const gross = known(v.gross);
  const dailyP = v.dailyAmounts.reduce((s, a) => s + paise(a), 0);
  const totalP = gross === null ? null : paise(gross) + dailyP;
  const diffP = totalP === null || allottedBudget === null ? null : paise(allottedBudget) - totalP;
  return {
    proposedBudget: known(v.proposedBudget), allottedBudget, previousDailyPayments: dailyP / 100, gross,
    totalCampaignCost: totalP === null ? null : totalP / 100, difference: diffP === null ? null : diffP / 100,
    status: diffP === null ? "UNAVAILABLE" : diffP < 0 ? "EXCEEDED" : "WITHIN",
  };
}

/**
 * Read-only view of a final settlement against the budget of its project vehicle (PIF). Paid daily payments of that vehicle
 * (Reference No. / UTR recorded, any driver) plus this settlement's Gross. Nothing here is stored or changes any amount.
 */
export async function budgetComparisonFor(p: any): Promise<BudgetComparison> {
  const [budget, first, daily]: any[] = await Promise.all([
    Budget.findById(p.budget).select("approvalStatus approvedVersion").lean(),
    BudgetEvent.findOne({ budget: p.budget, action: "SUBMITTED" }).sort({ version: 1 }).select("version").lean(),
    SettlementPayment.find({ trackingVehicle: p.trackingVehicle, category: "DAILY", status: { $in: ["APPROVED", "COMPLETED"] }, "completion.referenceNumber": { $nin: [null, ""] } }).select("amount").lean(),
  ]);
  const totalOf = async (version: unknown) => (version ? ((await BudgetVersion.findOne({ budget: p.budget, version }).select("total").lean()) as any)?.total : null);
  const [proposedBudget, allottedBudget] = await Promise.all([totalOf(first?.version), totalOf(budget?.approvalStatus === "APPROVED" ? budget.approvedVersion : null)]);
  return compareBudget({ proposedBudget, allottedBudget, gross: p.data?.gross, dailyAmounts: daily.map((x: any) => x.amount) });
}

/** Label / amount pairs shared by the salary PDF and the detail Excel. */
export function budgetLines(c: BudgetComparison): [string, number | null][] {
  return [
    ["RBP Proposed Budget", c.proposedBudget], ["Allotted / Approved Budget", c.allottedBudget], ["Previous Daily Payments", c.previousDailyPayments], ["Total Campaign Cost", c.totalCampaignCost],
    [c.status === "EXCEEDED" ? "Budget Exceeded by" : "Budget Remaining", c.difference === null ? null : Math.abs(c.difference)],
  ];
}
export const budgetStatusLabel = (c: BudgetComparison) => (c.status === "WITHIN" ? "Within Budget" : c.status === "EXCEEDED" ? "Budget Exceeded" : "Not available");
