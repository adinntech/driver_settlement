import test from "node:test";
import assert from "node:assert/strict";
import { compareBudget } from "../src/services/settlementBudget.service.js";
import "./dataEntryUser.js"; // DATA ENTRY MODE stays on

const base = { proposedBudget: 12000, allottedBudget: 10000, gross: 6000, dailyAmounts: [1000.1, 2000.2] };
const run = (over: Record<string, unknown> = {}) => compareBudget({ ...base, ...over });

test("below budget: daily payments + gross, with the remaining amount", () => {
  const c = run();
  assert.deepEqual([c.proposedBudget, c.allottedBudget, c.previousDailyPayments, c.totalCampaignCost, c.difference, c.status], [12000, 10000, 3000.3, 9000.3, 999.7, "WITHIN"]);
});

test("equal to budget is within budget", () => {
  const c = run({ allottedBudget: 9000.3 });
  assert.deepEqual([c.difference, c.status], [0, "WITHIN"]);
});

test("above budget: exceeded with the exact excess", () => {
  const c = run({ allottedBudget: 9000 });
  assert.deepEqual([c.difference, c.status], [-0.3, "EXCEEDED"]);
});

test("a missing allotted budget or gross is never treated as zero", () => {
  for (const over of [{ allottedBudget: null }, { allottedBudget: undefined }, { gross: undefined }]) {
    const c = run(over);
    assert.deepEqual([c.difference, c.status], [null, "UNAVAILABLE"], JSON.stringify(over));
  }
  assert.equal(run({ proposedBudget: null }).proposedBudget, null);
});
