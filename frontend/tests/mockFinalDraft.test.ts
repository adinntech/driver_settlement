import test from "node:test";
import assert from "node:assert/strict";
import { applyMockFinalDraft, isMockDraftTarget } from "../src/utils/mockFinalDraft";
import { finalFormFrom, finalTotals } from "../src/utils/settlement";

test("mock draft is only for vehicle TN58BL4204 and fills the screenshot values client-side", () => {
  assert.equal(isMockDraftTarget({ vehicleNo: "TN58BL4204" }), true);
  assert.equal(isMockDraftTarget({ vehicleNo: "TN00XX0000" }), false);
  const base = finalFormFrom(null);
  const f = applyMockFinalDraft(base);
  assert.deepEqual([f.location, f.campaignFrom, f.campaignTo, f.reportingDate], ["Chennai", "2026-12-07", "2026-12-10", "2026-12-09"]);
  assert.deepEqual([f.n.fixedMileage, f.n.dieselCost, f.n.perDayFood, f.n.onRoadDays, f.n.suspenseAmount], ["16", "109", "250", "1", "8883.18"]);
  const t = finalTotals(f);
  assert.equal(t.earningsTotal, 25000); // 1 day x Rs 250
  assert.equal(t.claimed, 776418); // visible rows only: 396 + 285 + 200 + 6883.18
  assert.equal(t.closingDeduction, 0); // the previous closing balance comes from the saved records, not the draft
  assert.equal(base.expenses.length, 0); // the input form is not mutated
});
