import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import BudgetSuggestionDrawer from "../src/components/BudgetSuggestionDrawer";
import { applySuggestion, type BudgetSuggestion } from "../src/utils/budgetSuggestion";
import { emptyDraft, updateToll } from "../src/utils/budgetForm";

const ctx = { campaignFrom: "2026-11-01", campaignTo: "2026-11-10", sundayHalt: false };
const data = {
  schemaVersion: 2, mileage: 12, estimatedKmPerDay: 100, onRoadDate: "2026-11-02", completionDate: "2026-11-05", sundayHalt: false,
  numberOfDays: 4, salaryAmount: 800, salaryUnit: "PER_DAY", tolls: [{ location: "Salem", rate: 120 }], others: [{ description: "Parking", amount: 50 }],
} as unknown as BudgetSuggestion["data"];

test("Apply copies the values into an editable draft and never touches the source", () => {
  const original = JSON.stringify(data);
  const { draft, keptDates } = applySuggestion(emptyDraft(ctx), data, ctx);
  assert.equal(keptDates, false);
  assert.deepEqual([draft.mileage, draft.salaryAmount, draft.numberOfDays, draft.onRoadDate, draft.tolls[0].location, draft.tolls[0].rate, draft.others[0].description], ["12", "800", "4", "2026-11-02", "Salem", "120", "Parking"]);
  const edited = updateToll({ ...draft, salaryAmount: "950" }, draft.tolls[0].id, { rate: "200" });
  assert.deepEqual([edited.salaryAmount, edited.tolls[0].rate], ["950", "200"]);
  assert.equal(JSON.stringify(data), original);
});

test("Apply keeps the target's schedule when the source dates are outside its campaign", () => {
  const target = { campaignFrom: "2026-12-01", campaignTo: "2026-12-03", sundayHalt: false };
  const { draft, keptDates } = applySuggestion(emptyDraft(target), data, target);
  assert.equal(keptDates, true);
  assert.deepEqual([draft.onRoadDate, draft.completionDate, draft.numberOfDays, draft.salaryAmount], ["2026-12-01", "2026-12-03", "3", "800"]);
});

test("the drawer shows the source vehicle and values with Apply and Close; Close only dismisses it", () => {
  const source: BudgetSuggestion = {
    budgetNumber: "BUD-1", status: "APPROVED", total: 5000, updatedAt: "2026-11-01T10:00:00Z", pifNumber: "PIF-00007",
    trackupNumber: "JS-00002/2026-27", vehicleType: "Centre", vehicleIndex: 2, vehicleNo: "TN01AB1234", data,
  };
  const html = renderToStaticMarkup(<BudgetSuggestionDrawer source={source} onApply={() => {}} onClose={() => {}} />);
  for (const text of ["Use this existing budget for the current vehicle?", "PIF-00007", "JS-00002/2026-27", "TN01AB1234", "BUD-1", "Parking", ">Apply<", 'aria-label="Close"'])
    assert.ok(html.includes(text), text);
  // no DOM test library: the wiring is checked in the source
  const page = readFileSync(new URL("../src/app/rbp/budget/page.tsx", import.meta.url), "utf8");
  for (const wiring of ["const closeOffer = useCallback(() => setOffered(false), []);", "onApply={copySuggestion} onClose={closeOffer}", "suggestion={budget ? null : (res.data.suggestion ?? null)}"])
    assert.ok(page.includes(wiring), wiring);
});
