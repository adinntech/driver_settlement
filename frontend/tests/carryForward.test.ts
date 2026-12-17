import test from "node:test";
import assert from "node:assert/strict";
import { finalFormFrom, finalPayload, finalTotals, validateFinalForm, type FinalForm } from "../src/utils/settlement";

const form = (suspense: string, carried: string, historicalSource: boolean, deduction = ""): FinalForm => {
  const f = finalFormFrom(null);
  Object.assign(f.n, { fixedMileage: "10", onRoadDays: "1", perDaySalary: "10000", suspenseAmount: suspense });
  return { ...f, campaignFrom: "2026-01-01", campaignTo: "2026-01-31", historicalSource, carriedAvailable: carried, deductions: { ...f.deductions, vehicleDamage: deduction } };
};
const money = (f: FinalForm) => { const t = finalTotals(f); return [t.net / 100, t.carried / 100, t.totalDeduction / 100]; };

test("a historical source takes its suspense in full too: no excess row, the negative net is the balance owed", () => {
  const f = form("15000", "", true, "1000");
  assert.deepEqual(money(f), [-6000, 0, 16000]);
  assert.deepEqual(validateFinalForm(f, null), []);
});

test("a live project may now go negative: its own suspense is taken in full", () => {
  const f = form("15000", "", false);
  assert.deepEqual(validateFinalForm(f, null), []);
  assert.ok(money(f)[0] < 0);
});

test("carried suspense takes only what is left after deductions and own suspense", () => {
  assert.deepEqual(money(form("1000", "6000", false, "5000")), [0, 4000, 10000]);
  assert.deepEqual(money(form("1000", "3000", false)), [6000, 3000, 4000]);
  assert.equal((finalPayload(form("1000", "3000", false), "key12345") as Record<string, unknown>).carriedAvailable, "3000");
});

test("Net = Gross - Suspense, counted once: 8,214.18 - 8,883.18 = -669.00", () => {
  const f = finalFormFrom(null);
  Object.assign(f.n, { fixedMileage: "10", onRoadDays: "1", perDaySalary: "8214.18", suspenseAmount: "8883.18" });
  const t = finalTotals(f);
  assert.deepEqual([t.gross, t.totalDeduction, t.net], [821418, 888318, -66900]);
});
