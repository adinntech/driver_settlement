/* eslint-disable @typescript-eslint/no-explicit-any */
// A negative final settlement is recovered only by a settlement of a LATER earning period, never by an earlier one.
process.env.MONGO_URI = "mongodb://127.0.0.1:27017/driver_settlement_test_closing_chronology";
process.env.JWT_SECRET = "test-secret";

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

const { openClosingSources, allocateClosing, adjustedFrom } = await import("../src/services/closingBalance.js");
const { SettlementPayment } = await import("../src/models/SettlementPayment.js");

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

const oid = () => new mongoose.Types.ObjectId();
let n = 0;
const fin = (driver: mongoose.Types.ObjectId, amount: number, fromDate: string, toDate: string, o: any = {}) => ({
  _id: oid(), paymentNumber: `DSE-T${++n}`, category: "FINAL", status: "PENDING", projectType: "SIGNAGE", driver, amount, fromDate, toDate, data: { netAmount: amount },
  createdAt: new Date(Date.now() + n * 1000), idempotencyKey: oid().toString(), ...o,
});
const take = (id: unknown, amt: number, over: object[] = []) => ({ data: { previousClosing: { total: amt, sources: [{ sourceId: String(id), amount: amt }, ...over] } } });

for (const projectType of ["SIGNAGE", "ROADSHOW"]) {
  test(`${projectType}: later negative never deducts from an earlier period; the next future one recovers it`, async () => {
    const d = oid();
    const early = fin(d, 541, "2026-12-04", "2026-12-06", { projectType, status: "COMPLETED" });
    const late = fin(d, -135, "2026-12-08", "2026-12-12", { projectType, createdAt: new Date("2030-01-01") }); // created / submitted AFTER the earlier one
    await SettlementPayment.collection.insertMany([early, late]);
    const before = JSON.stringify(await SettlementPayment.collection.findOne({ _id: early._id }));

    // the earlier period (04-06 Dec) sees nothing, even though the late one was saved first or later
    assert.equal((await openClosingSources(String(d), String(early._id), "2026-12-04")).total, 0);
    assert.equal((await openClosingSources(String(d), undefined, "2026-12-04")).total, 0);
    // a period starting on or before the late one's last day cannot take it either
    assert.equal((await openClosingSources(String(d), undefined, "2026-12-12")).total, 0);
    // the next future period recovers it, with its source shown
    const next = await openClosingSources(String(d), undefined, "2026-12-13");
    assert.deepEqual([next.total, next.sources.map((s) => [s.reference, s.amount, s.fromDate, s.toDate])], [135, [[late.paymentNumber, 135, "2026-12-08", "2026-12-12"]]]);
    // the approved / paid historical record is untouched
    assert.equal(JSON.stringify(await SettlementPayment.collection.findOne({ _id: early._id })), before);
  });
}

test("partial recovery carries the rest forward; several negatives recover in earning-period order; resubmits never double count", async () => {
  const d = oid();
  // created in the opposite order of their periods
  const dec = fin(d, -300, "2026-12-14", "2026-12-18", { createdAt: new Date("2026-12-01") });
  const nov = fin(d, -100, "2026-11-01", "2026-11-05", { createdAt: new Date("2026-12-20") });
  await SettlementPayment.collection.insertMany([dec, nov]);
  const open = (except?: string, before = "2026-12-25") => openClosingSources(String(d), except, before);

  const all = await open();
  assert.deepEqual(all.sources.map((s) => [s.sourceId, s.amount]), [[String(nov._id), 100], [String(dec._id), 300]]); // oldest period first
  // a settlement starting 2026-12-10 only sees November
  assert.equal((await open(undefined, "2026-12-10")).total, 100);

  // first future settlement recovers 250: all of November, 150 of December (partial)
  const alloc1 = allocateClosing(all.sources, 25000);
  assert.deepEqual(alloc1.map((s) => s.amount), [100, 150]);
  const s1 = fin(d, 0, "2026-12-25", "2026-12-28", take(nov._id, 100, [{ sourceId: String(dec._id), amount: 150 }]));
  await SettlementPayment.collection.insertOne(s1);
  assert.deepEqual([(await open("", "2026-12-30")).total], [150]);       // remaining 150 carried on
  // re-saving / resubmitting s1 sees its own recovery as still open: 250 again, not 400 and not 0
  assert.equal((await open(String(s1._id), "2026-12-30")).total, 400 - 0);
  // a later settlement takes the remaining 150 only
  assert.deepEqual(allocateClosing((await open(undefined, "2026-12-30")).sources, 99900).map((s) => [s.sourceId, s.amount]), [[String(dec._id), 150]]);
  // rejecting s1 releases what it took
  await SettlementPayment.collection.updateOne({ _id: s1._id }, { $set: { status: "REJECTED" } });
  assert.equal((await open(undefined, "2026-12-30")).total, 400);
  assert.equal(await adjustedFrom(String(d), String(dec._id)), 0);
});
