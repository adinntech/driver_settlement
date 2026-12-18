import test from "node:test";
import assert from "node:assert/strict";
import { travelKmError, finalFormFrom, finalPayload, finalTotals, travelPayPaise, validateFinalForm } from "../src/utils/settlement";

const blank = () => finalFormFrom(null);

test("live Travel Pay: KM x Rs 1 + Rs 100; empty KM adds nothing; it flows into the net amount", () => {
  assert.equal(travelPayPaise({ travelPay: "", travelKm: "200" }), 30000);
  assert.equal(travelPayPaise({ travelPay: "", travelKm: "250" }), 35000);
  assert.equal(travelPayPaise({ travelPay: "", travelKm: "" }), 0);
  assert.equal(travelPayPaise({ travelPay: "1500", travelKm: "" }), 150000);
  const f = blank();
  f.n.travelKm = "200";
  assert.equal(finalTotals(f).net, 30000);
});

test("travel KM and details are sent; a reversed period is refused", () => {
  const f = { ...blank(), campaignFrom: "2026-11-10", campaignTo: "2026-11-01", travelDetails: " Pune " };
  f.n.travelKm = "10";
  assert.match(validateFinalForm(f, null).join("|"), /before the Start Date/);
  const body = finalPayload(f, "key") as Record<string, unknown>;
  assert.deepEqual([body.travelKm, body.travelDetails], ["10", "Pune"]);
});

test("minimum 200 KM: empty ok, 199 rejected, 200 / 250 accepted, junk rejected", () => {
  const msg = "Minimum travel distance is 200 KM.";
  assert.equal(travelKmError(""), null);
  assert.equal(travelKmError("199"), msg);
  assert.equal(travelKmError("0"), msg);
  assert.equal(travelKmError("200"), null);
  assert.equal(travelKmError("250"), null);
  for (const [km, ok] of [["", true], ["199", false], ["200", true], ["250", true], ["abc", false], ["-5", false]] as const) {
    const f = blank();
    f.n.travelKm = km;
    assert.equal(validateFinalForm(f, null).some((m) => /Minimum travel|digits only/.test(m)), !ok, km);
  }
  const f = blank();
  f.n.travelKm = "199";
  assert.equal(f.n.travelKm, "199"); // never auto-changed
});

test("pending closing balance: adjusted automatically up to what is left, the rest stays pending", () => {
  const f = blank();
  Object.assign(f.n, { fixedMileage: "8", onRoadDays: "5", perDaySalary: "800", travelKm: "", suspenseAmount: "0" }); // gross 4,000
  assert.equal(finalTotals(f).net, 400000);
  f.closingAvailable = "700"; // partial: fully covered by the room
  let t = finalTotals(f);
  assert.deepEqual([t.closingDeduction, t.totalDeduction, t.net], [70000, 70000, 330000]);
  f.closingAvailable = "5000"; // more than the gross: only 4,000 is adjusted, 1,000 stays pending, net 0
  t = finalTotals(f);
  assert.deepEqual([t.closingDeduction, t.totalDeduction, t.net], [400000, 400000, 0]);
  f.n.suspenseAmount = "4500"; // own suspense above the gross: nothing left to adjust, the net is negative (a new pending balance)
  t = finalTotals(f);
  assert.deepEqual([t.closingDeduction, t.net], [0, -50000]);
  assert.ok(!validateFinalForm(f, null).some((m) => /more than the gross/.test(m)));
  assert.equal((finalPayload(f, "key") as Record<string, unknown>).closingAvailable, "5000");
});

test("multiple travel entries: totals, validation, payload and reload", () => {
  const f = blank();
  f.travels = [{ id: "a", km: "200", details: "Pune" }, { id: "b", km: "250", details: "" }];
  assert.equal(finalTotals(f).net, 65000);
  assert.deepEqual(validateFinalForm(f, null).filter((m) => /Travel/.test(m)), []);
  f.travels[1].km = "150";
  assert.match(validateFinalForm(f, null).join("|"), /Travel 2: Minimum travel distance/);
  f.travels[1].km = "250";
  const body = finalPayload(f, "key") as Record<string, unknown>;
  assert.deepEqual(body.travels, [{ km: "200", details: "Pune" }, { km: "250", details: undefined }]);
  assert.equal("travelKm" in body, false);
  const saved = { travels: [{ km: 200, price: 300, details: "Pune" }, { km: 250, price: 350, details: null }], rates: { travelKm: 450, travelPay: 650 }, travelDetails: "Pune" };
  assert.deepEqual(finalFormFrom(null, saved).travels.map((t) => [t.km, t.details]), [["200", "Pune"], ["250", ""]]);
  assert.deepEqual(finalFormFrom(null, { rates: { travelKm: 200 }, travelDetails: "Pune" }).travels.map((t) => [t.km, t.details]), [["200", "Pune"]]); // saved before multiple entries
});
