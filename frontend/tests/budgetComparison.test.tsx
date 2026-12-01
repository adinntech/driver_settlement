import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import BudgetComparisonCards from "../src/components/settlement/BudgetComparisonCards";
import type { BudgetComparison } from "../src/utils/settlement";

const base: BudgetComparison = { proposedBudget: 12000, allottedBudget: 10000, previousDailyPayments: 3000, gross: 6000, totalCampaignCost: 9000, difference: 1000, status: "WITHIN" };
const html = (over: Partial<BudgetComparison> = {}) => renderToStaticMarkup(<BudgetComparisonCards c={{ ...base, ...over }} netAmount={2500} />);

test("below and equal budget show Within Budget with the remaining amount", () => {
  for (const h of [html(), html({ totalCampaignCost: 10000, difference: 0 })])
    assert.ok(h.includes("Within Budget") && h.includes("bc-within") && h.includes("Remaining") && !h.includes("bc-exceeded"));
});

test("above budget shows Budget Exceeded with the excess", () => {
  const h = html({ allottedBudget: 8000, difference: -1000, status: "EXCEEDED" });
  assert.ok(h.includes("Budget Exceeded") && h.includes("bc-exceeded") && h.includes("Excess") && !h.includes("bc-within"));
});

test("missing budgets read Not available, with no status colour", () => {
  const h = html({ proposedBudget: null, allottedBudget: null, difference: null, status: "UNAVAILABLE" });
  assert.ok(h.includes("Not available") && h.includes("Comparison not available") && !h.includes("bc-within") && !h.includes("bc-exceeded"));
});
