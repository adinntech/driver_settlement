/* eslint-disable @typescript-eslint/no-explicit-any */
// Negative net settlements and the per-driver closing balance carried into the driver's next final settlement.
process.env.MONGO_URI = "mongodb://127.0.0.1:27017/driver_settlement_test_closing_balance";
process.env.JWT_SECRET = "test-secret";

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

const { validateFinalInput, finalData } = await import("../src/utils/settlement.js");
const { settleSuspense } = await import("../src/services/suspenseLedger.js");
const { openClosingSources, allocateClosing, adjustedFrom } = await import("../src/services/closingBalance.js");
const { SettlementPayment } = await import("../src/models/SettlementPayment.js");

const base = { fixedMileage: "8", onRoadDays: "5", perDaySalary: "800", idempotencyKey: "abcdefgh9" };
const campaign = { fromDate: "2026-11-01", toDate: "2026-11-10", totalDays: 10 };
const validate = (more: object) => validateFinalInput({ ...base, ...more }, { totalDays: 10 });

before(async () => {
  assert.match(new URL(process.env.MONGO_URI!).pathname, /^\/driver_settlement_test_/);
  await mongoose.connect(process.env.MONGO_URI!);
  assert.match(mongoose.connection.name, /_test_/);
  await mongoose.connection.dropDatabase();
});
after(async () => {
  assert.match(mongoose.connection.name, /_test_/);
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test("net amount: positive, zero and negative are all accepted", () => {
  // gross 4000 (5 days x 800)
  for (const [susp, net] of [["500", 3500], ["4000", 0], ["5000", -1000]] as const) {
    const v = validate({ suspenseAmount: susp });
    assert.deepEqual(v.errors, [], susp);
    const d = finalData(v.data!, campaign);
    assert.equal(d.netAmount, net, susp);
    settleSuspense(d, { historical: false, split: false, sources: [], advanceIds: [] });
    assert.equal(d.netAmount, net, `after settle ${susp}`);
    assert.equal(d.totalDeduction, 4000 - net);
  }
  // other fields are still validated
  assert.match(validate({ perDaySalary: "-5", suspenseAmount: "9999" }).errors.join(), /cannot be negative/);
});

test("a historical source takes its suspense in full: negative net, no excess", () => {
  const d: any = finalData(validate({ suspenseAmount: "5000" }).data!, campaign);
  settleSuspense(d, { historical: true, split: false, sources: [], advanceIds: [] });
  assert.deepEqual([d.suspenseAmount, d.suspenseExcess, d.netAmount], [5000, undefined, -1000]);
});

const oid = () => new mongoose.Types.ObjectId();
const final = (driver: mongoose.Types.ObjectId, amount: number, status: string, extra: object = {}) => ({
  _id: oid(), paymentNumber: `DSE-${Math.random().toString(36).slice(2, 8)}`, category: "FINAL", status, driver, amount, data: { netAmount: amount }, createdAt: new Date(), idempotencyKey: new mongoose.Types.ObjectId().toString(), ...extra,
});

test("pending closing balance: first, next, partial, full and repeated saves; per driver; rejection releases", async () => {
  const a = oid(), b = oid();
  const first = final(a, -700, "PENDING"), positive = final(a, 900, "PENDING"), bFirst = final(b, -250, "PENDING"), rejected = final(a, -50, "REJECTED");
  await SettlementPayment.collection.insertMany([first, positive, bFirst, rejected]);

  // first settlement saved with a negative net: its absolute amount is A's pending balance (not positive nets, not rejected, not B's)
  const open = async (d: mongoose.Types.ObjectId, except?: string) => openClosingSources(String(d), except);
  assert.deepEqual([(await open(a)).total, (await open(a)).sources.map((s) => s.sourceId)], [700, [String(first._id)]]);
  assert.equal((await open(b)).total, 250);
  assert.equal((await open(oid())).total, 0);

  // next settlement adjusts 300 of 700 (partial): 400 stays pending, and the split is recorded oldest first
  const alloc = allocateClosing((await open(a)).sources, 30000);
  assert.deepEqual(alloc.map((s) => [s.sourceId, s.amount]), [[String(first._id), 300]]);
  const second = final(a, 0, "PENDING", { data: { netAmount: 0, previousClosing: { total: 300, sources: alloc } } });
  await SettlementPayment.collection.insertOne(second);
  assert.equal((await open(a)).total, 400);
  assert.equal((await open(b)).total, 250); // driver B untouched

  // repeated save / edit / resubmit of the same settlement sees its own adjustment as still open: never 300 twice
  assert.equal((await open(a, String(second._id))).total, 700);
  assert.equal(await adjustedFrom(String(a), String(first._id)), 30000); // the source cannot be lowered below this

  // full adjustment by a third settlement takes the remaining 400
  const third = final(a, 0, "COMPLETED", { data: { netAmount: 0, previousClosing: { total: 400, sources: allocateClosing((await open(a)).sources, 40000) } } });
  await SettlementPayment.collection.insertOne(third);
  assert.equal((await open(a)).total, 0);

  // rejecting the second releases its 300; a negative net on the third would be a new pending balance
  await SettlementPayment.collection.updateOne({ _id: second._id }, { $set: { status: "REJECTED" } });
  assert.equal((await open(a)).total, 300);
  const fourth = final(a, -120, "PENDING");
  await SettlementPayment.collection.insertOne(fourth);
  assert.deepEqual((await open(a)).sources.map((s) => s.amount), [300, 120]);
});
