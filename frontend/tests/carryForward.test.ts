import test from "node:test";
import assert from "node:assert/strict";
import { finalFormFrom, finalPayload, finalTotals, validateFinalForm, type FinalForm } from "../src/utils/settlement";

const form = (suspense: string, carried: string, historicalSource: boolean, deduction = ""): FinalForm => {
  const f = finalFormFrom(null);
  Object.assign(f.n, { fixedMileage: "10", onRoadDays: "1", perDaySalary: "10000", suspenseAmount: suspense });
  return { ...f, campaignFrom: "2026-01-01", campaignTo: "2026-01-31", historicalSource, carriedAvailable: carried, deductions: { ...f.deductions, vehicleDamage: deduction } };
};
const money = (f: FinalForm) => { const t = finalTotals(f); return [t.net / 100, t.suspenseExcess / 100, t.carried / 100, t.totalDeduction / 100]; };

test("a historical source may exceed the gross: net 0, the rest carried on", () => {
  const f = form("15000", "", true, "1000");
  assert.deepEqual(money(f), [0, 6000, 0, 10000]);
  assert.deepEqual(validateFinalForm(f, null), []);
});

test("a live project is still refused when its own suspense is above the gross", () => {
  assert.match(validateFinalForm(form("15000", "", false), null).join(), /more than the gross/);
});

test("carried suspense takes only what is left after deductions and own suspense", () => {
  assert.deepEqual(money(form("1000", "6000", false, "5000")), [0, 0, 4000, 10000]);
  assert.deepEqual(money(form("1000", "3000", false)), [6000, 0, 3000, 4000]);
  assert.equal((finalPayload(form("1000", "3000", false), "key12345") as Record<string, unknown>).carriedAvailable, "3000");
});
