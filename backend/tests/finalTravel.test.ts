// Final settlement: Travel KM x rate and an edited campaign period.
import test from "node:test";
import assert from "node:assert/strict";
import { finalData, finalPeriod, validateFinalInput } from "../src/utils/settlement.js";

const base = { fixedMileage: "8", onRoadDays: "5", perDaySalary: "800", idempotencyKey: "abcdefgh9" };
const check = (more: object) => validateFinalInput({ ...base, ...more }, { totalDays: 10 });
const campaign = { fromDate: "2026-11-01", toDate: "2026-11-10", totalDays: 10 };

test("Travel Pay is KM x Rs 1 + Rs 100 food; client rate and amount are ignored", () => {
  for (const [km, pay] of [["200", 300], ["250", 350], ["300.5", 400.5]] as const) {
    const v = check({ travelKm: km, travelRate: "12.40", travelPay: "99999", travelDetails: "Pune" });
    assert.deepEqual(v.errors, []);
    const d = finalData(v.data!, campaign);
    assert.deepEqual([d.rates.travelKm, d.rates.travelRate, d.rates.travelPay], [Number(km), 1, pay]);
    assert.equal(d.netAmount, 4000 + pay);
    assert.equal(d.travelDetails, "Pune");
  }
});

test("without KM no food allowance is added; the saved amount stands; invalid KM is refused", () => {
  assert.equal(finalData(check({ travelPay: "1500" }).data!, campaign).netAmount, 5500);
  assert.equal(finalData(check({}).data!, campaign).rates.travelPay, 0);
  for (const km of ["199", "199.99", "0", "10"]) assert.match(check({ travelKm: km }).errors.join(), /Minimum travel distance is 200 KM\./);
  assert.deepEqual(check({ travelKm: "" }).errors, []);
  assert.deepEqual(check({ travelKm: "200" }).errors, []);
  assert.equal(finalData(check({ travelKm: "250" }).data!, campaign).rates.travelPay, 350);
  assert.match(check({ travelKm: "-1" }).errors.join(), /Travel KM cannot be negative/);
  assert.match(check({ travelKm: "abc" }).errors.join(), /Travel KM/);
});

test("campaign period: the project's by default, edited dates give their own day count", () => {
  assert.equal(finalPeriod({}, { ...campaign, totalDays: 8 }).period.totalDays, 8);
  const p = finalPeriod({ campaignFrom: "2026-11-01", campaignTo: "2026-11-15" }, campaign);
  assert.deepEqual([p.errors, p.period.days, p.period.totalDays], [[], 15, 15]);
  assert.match(finalPeriod({ campaignTo: "2026-10-01" }, campaign).errors.join(), /before the Start Date/);
  assert.match(finalPeriod({ campaignFrom: "2026-13-01" }, campaign).errors.join(), /valid date/);
  assert.match(finalPeriod({ campaignTo: "2028-11-01" }, campaign).errors.join(), /366/);
});

test("multiple travel entries: each is KM x Rs 1 + Rs 100, summed into the net; legacy fields are the totals", () => {
  const v = check({ travels: [{ km: "200", details: "Pune" }, { km: "250.5", details: "Goa" }], travelKm: "5", travelPay: "99999" });
  assert.deepEqual(v.errors, []);
  const d = finalData(v.data!, campaign);
  assert.deepEqual(d.travels, [{ km: 200, price: 300, details: "Pune" }, { km: 250.5, price: 350.5, details: "Goa" }]);
  assert.deepEqual([d.rates.travelKm, d.rates.travelPay, d.netAmount, d.travelDetails], [450.5, 650.5, 4650.5, "Pune | Goa"]);
});

test("multiple travel entries: below 200 KM, junk, non-list and too many are refused", () => {
  assert.match(check({ travels: [{ km: "200" }, { km: "199" }] }).errors.join(), /Travel 2: minimum travel distance is 200 KM\./);
  assert.match(check({ travels: [{ km: "" }] }).errors.join(), /Travel 1: minimum/);
  assert.match(check({ travels: [{ km: "abc" }] }).errors.join(), /Travel 1 KM/);
  assert.match(check({ travels: "x" }).errors.join(), /must be a list/);
  assert.match(check({ travels: Array.from({ length: 21 }, () => ({ km: "200" })) }).errors.join(), /Too many travel entries/);
  assert.deepEqual(check({ travels: [] }).errors, []);
});

test("a legacy single entry is reported as one travels row", () => {
  const d = finalData(check({ travelKm: "200", travelDetails: "Pune" }).data!, campaign);
  assert.deepEqual(d.travels, [{ km: 200, price: 300, details: "Pune" }]);
  assert.deepEqual(finalData(check({}).data!, campaign).travels, []);
});
