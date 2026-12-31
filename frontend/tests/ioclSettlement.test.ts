import test from "node:test";
import assert from "node:assert/strict";
import { finalFormFrom, finalPayload, finalTotals, validateFinalForm, type SettlementContext } from "../src/utils/settlement";
import { settlementNote } from "../src/utils/iocl";

const ctx = (amount: number, litres: number, suspense: number) => ({
  trackingVehicle: "a".repeat(24), trackupNumber: "TRK-1", pifNumber: "PIF-1", clientName: "Client", projectType: "ROADSHOW", vehicleNo: "MH12AB1234", driverNumber: "DR-1", driverName: "Ravi",
  approvedBudgetAmount: 50000, budgetVersion: 1, campaign: { fromDate: "2026-11-01", toDate: "2026-11-30", totalDays: 30, location: "Pune", jsNumber: "JS-9", reportingDate: "2026-11-01" },
  bank: { accountName: null, bankName: null, ifscCode: null, accountNumber: null }, existingFinal: null, iocl: { amount, litres, count: amount ? 2 : 0 },
  prefill: { fixedMileage: 8, perDaySalary: 800, suspenseAmount: suspense, ioclLitres: litres },
}) as unknown as SettlementContext;

test("IOCL fuel is an automatic expense row, does not change the Net and is not sent", () => {
  const f = finalFormFrom(ctx(1500.5, 15, 1500.5));
  assert.deepEqual(f.expenses.map((e) => [e.category, e.description, e.cost, e.auto]), [["FUEL", "IOCL CARD", "1500.50", true]]);
  assert.equal(f.n.ioclLitres, "15");
  assert.equal(finalTotals(f).net, finalTotals(finalFormFrom(ctx(0, 0, 0))).net);
  assert.deepEqual(finalPayload(f, "key12345").expenses, []);
  const typed = { ...f, expenses: [...f.expenses, { id: "x", category: "FUEL", description: "Iocl fuel", quantity: "1", cost: "10", approved: "" }] };
  assert.ok(validateFinalForm(typed, 30).some((e) => /added automatically/.test(e)));
  assert.ok(!validateFinalForm(f, 30).some((e) => /added automatically/.test(e)));
});

test("a correction replaces the saved IOCL row and litres; typed litres and older settlements stay", () => {
  const saved = (litres: number, iocl?: object) => ({ fuel: { ioclLitres: litres }, estimate: {}, rates: {}, days: {}, deductions: {}, ...(iocl ? { iocl } : {}), expenses: [{ category: "FUEL", description: "IOCL CARD", quantity: 1, cost: 1000, approved: 1000 }, { category: "TOLL", description: null, quantity: 1, cost: 5, approved: 5 }] });
  const f = finalFormFrom(ctx(1500, 15, 1500), saved(10, { amount: 1000, litres: 10 }));
  assert.deepEqual(f.expenses.map((e) => [e.category, e.cost]), [["FUEL", "1500.00"], ["TOLL", "5"]]);
  assert.equal(f.n.ioclLitres, "15");
  assert.equal(finalFormFrom(ctx(1500, 15, 1500), saved(12, { amount: 1000, litres: 10 })).n.ioclLitres, "12");
  assert.equal(finalFormFrom(ctx(0, 0, 0), saved(10)).expenses.length, 2);
});

test("the IOCL list says where a sale stands", () => {
  assert.match(settlementNote({ paymentNumber: "DSE-1", state: "LATE" }), /Uploaded after DSE-1/);
});
