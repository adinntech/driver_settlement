/* eslint-disable @typescript-eslint/no-explicit-any */
process.env.MONGO_URI = "mongodb://127.0.0.1:27017/driver_settlement_test_drivernumber";
process.env.JWT_SECRET = "test-secret";
process.env.STORAGE_TYPE = "local";

import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

// SAFETY: modules are imported dynamically after the config points at the throw-away test database.
const { config: cfg } = await import("../src/config/index.js");
cfg.mongoUri = "mongodb://127.0.0.1:27017/driver_settlement_test_drivernumber";
const { connectDB } = await import("../src/db/connect.js");
const { Driver, DriverHistory } = await import("../src/models/Driver.js");
const { VehicleAllotment } = await import("../src/models/VehicleAllotment.js");
const { DriverAdvance } = await import("../src/models/DriverAdvance.js");
const { SettlementPayment } = await import("../src/models/SettlementPayment.js");
const { planDriverNumberMigration, applyDriverNumberMigration, staleSnapshotCounts } = await import("../src/services/driverNumberMigration.service.js");
const { createDriver } = await import("../src/services/driver.service.js");

const oid = () => new mongoose.Types.ObjectId();
const ids = { a: oid(), b: oid(), c: oid(), d: oid(), e: oid() };
const t = (s: string) => new Date(s);
const availability = { status: "AVAILABLE", availableFromDate: "2026-01-15", availableFromTime: "09:30" };

test("setup", async () => {
  await connectDB();
  assert.match(mongoose.connection.name, /_test_/);
  await mongoose.connection.db!.dropDatabase();
  await Driver.syncIndexes();
  await DriverHistory.syncIndexes();
  const base = { createdBy: "RBP", updatedBy: "RBP", status: "ACTIVE" };
  // random old codes, inserted out of order; c and d share createdAt; e has no createdAt (its _id time is now: last);
  // a's new number DR-0002 is c's old one, so a direct rename would clash
  await Driver.collection.insertMany([
    { _id: ids.a, driverNumber: "DR-5821", driverName: "Second", mobileDigits: "9000000002", createdAt: t("2026-02-01T00:00:00Z"), bank: "keep", ...base },
    { _id: ids.b, driverNumber: "DR-1037", driverName: "First", mobileDigits: "9000000001", createdAt: t("2026-01-01T00:00:00Z"), ...base },
    { _id: ids.c, driverNumber: "DR-0002", driverName: "Third", mobileDigits: "9000000003", createdAt: t("2026-03-01T00:00:00Z"), ...base },
    { _id: ids.d, driverName: "Fourth (no code)", mobileDigits: "9000000004", createdAt: t("2026-03-01T00:00:00Z"), ...base },
    { _id: ids.e, driverNumber: "DR-77777", driverName: "Fifth", mobileDigits: "9000000005", ...base },
  ] as any[]);
  const [first, second] = [ids.c, ids.d].sort((x, y) => String(x).localeCompare(String(y)));
  (globalThis as any).tie = { first, second };
  await VehicleAllotment.collection.insertMany([{ driver: ids.a, driverNumber: "DR-5821", driverName: "Second", other: "x" }, { driverNumber: "DR-5821", note: "no driver link" }] as any[]);
  await DriverAdvance.collection.insertOne({ driver: ids.b, driverNumber: "DR-1037", driverName: "First", finalAdvanceAmount: 1234 } as any);
  await SettlementPayment.collection.insertOne({ driver: ids.c, driverNumber: "DR-0002", driverName: "Third", amount: 500 } as any);
});

test("dry run: oldest first, tie by _id, missing createdAt reported, nothing written", async () => {
  const plan = await planDriverNumberMigration();
  const { first, second } = (globalThis as any).tie;
  assert.deepEqual(plan.mapping.map((m) => [m.id, m.from, m.to]), [
    [String(ids.b), "DR-1037", "DR-0001"],
    [String(ids.a), "DR-5821", "DR-0002"],
    [String(first), first.equals(ids.c) ? "DR-0002" : null, "DR-0003"],
    [String(second), second.equals(ids.c) ? "DR-0002" : null, "DR-0004"],
    [String(ids.e), "DR-77777", "DR-0005"],
  ]);
  assert.deepEqual(plan.missingCreatedAt.map((m) => m.id), [String(ids.e)]);
  assert.equal(plan.duplicateCreatedAt.length, 1);
  assert.deepEqual((await staleSnapshotCounts(plan.mapping)), { vehicleallotments: 1, clearances: 0, vehicledeliveries: 0, driveradvances: 1, historicalsuspenses: 0, suspensecarryforwards: 0, rsapayments: 0, settlementpayments: 1 });
  assert.equal(await Driver.countDocuments({ driverNumber: "DR-5821" }), 1);
});

test("apply: numbers reassigned, _id and other fields kept, snapshots follow, history and mapping recorded", async () => {
  const r = await applyDriverNumberMigration(await planDriverNumberMigration(), "SYSTEM");
  assert.equal(r.renumbered, 5);
  const a: any = await Driver.findById(ids.a).lean();
  assert.deepEqual([a.driverNumber, a.driverName, a.mobileDigits, a.bank], ["DR-0002", "Second", "9000000002", "keep"]);
  assert.equal(((await Driver.findById(ids.b).lean()) as any).driverNumber, "DR-0001");
  assert.equal(((await Driver.findById(ids.e).lean()) as any).driverNumber, "DR-0005");
  const al: any[] = await VehicleAllotment.collection.find({}).toArray();
  assert.deepEqual(al.map((x) => [x.driverNumber, x.other ?? x.note]), [["DR-0002", "x"], ["DR-5821", "no driver link"]]); // unlinked record untouched
  const adv: any = await DriverAdvance.collection.findOne({});
  assert.deepEqual([adv.driverNumber, adv.finalAdvanceAmount, String(adv.driver)], ["DR-0001", 1234, String(ids.b)]);
  assert.equal(((await SettlementPayment.collection.findOne({})) as any).driverNumber, ((await Driver.findById(ids.c).lean()) as any).driverNumber);
  const h: any = await DriverHistory.findOne({ driver: ids.a }).lean();
  assert.deepEqual(h.changes, [{ field: "driverNumber", from: "DR-5821", to: "DR-0002" }]);
  const log: any = await mongoose.connection.db!.collection("driver_number_migrations").findOne({ _id: ids.a } as any);
  assert.deepEqual([log.from, log.to], ["DR-5821", "DR-0002"]);
});

test("idempotent: a second run changes nothing and adds no history", async () => {
  const before = await DriverHistory.countDocuments();
  const plan = await planDriverNumberMigration();
  assert.equal(plan.changes.length, 0);
  const r = await applyDriverNumberMigration(plan, "SYSTEM");
  assert.equal(r.renumbered, 0);
  assert.ok(Object.values(r.snapshots).every((n) => n === 0));
  assert.equal(await DriverHistory.countDocuments(), before);
});

test("an interrupted run (drivers left on temporary numbers) is completed by running again; original numbers kept", async () => {
  await Driver.collection.updateOne({ _id: ids.a }, { $set: { driverNumber: `TMP-${ids.a}` } });
  await applyDriverNumberMigration(await planDriverNumberMigration(), "SYSTEM");
  assert.equal(((await Driver.findById(ids.a).lean()) as any).driverNumber, "DR-0002");
  const log: any = await mongoose.connection.db!.collection("driver_number_migrations").findOne({ _id: ids.a } as any);
  assert.equal(log.from, "DR-5821");
});

test("new drivers continue from the highest number", async () => {
  const d: any = await createDriver({ driverName: "Sixth", driverType: "COMPANY_DRIVER", mobileNumber: "9000000006" , availability }, "RBP");
  assert.equal(d.driverNumber, "DR-0006");
  const all = await Promise.all(Array.from({ length: 10 }, (_, i) => createDriver({ driverName: `Par ${String.fromCharCode(65 + i)}`, driverType: "ACTING_DRIVER", mobileNumber: String(9100000000 + i) , availability }, "RBP")));
  assert.deepEqual(all.map((x: any) => x.driverNumber).sort(), Array.from({ length: 10 }, (_, i) => `DR-${String(7 + i).padStart(4, "0")}`));
  // a failed request (duplicate mobile) saves nothing and does not skip a number
  await assert.rejects(createDriver({ driverName: "Dup", driverType: "ACTING_DRIVER", mobileNumber: "9000000006" , availability }, "RBP"));
  const next: any = await createDriver({ driverName: "After", driverType: "ACTING_DRIVER", mobileNumber: "9200000000" , availability }, "RBP");
  assert.equal(next.driverNumber, "DR-0017");
});

test("cleanup", async () => {
  assert.match(mongoose.connection.name, /_test_/);
  await mongoose.connection.db!.dropDatabase();
  await mongoose.disconnect();
});
