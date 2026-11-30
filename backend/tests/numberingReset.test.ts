/* eslint-disable @typescript-eslint/no-explicit-any */
// Sequential Job Sheet / PIF numbers, and the go-live wipe that restarts them while keeping the logins.
process.env.ROADSHOW = "on";
process.env.MONGO_URI = "mongodb://127.0.0.1:27017/driver_settlement_test_numbering";
process.env.JWT_SECRET = "test-secret";
process.env.RSOP_USERNAME = "RSOP";
process.env.RSOP_PASSWORD = "p1";
process.env.STORAGE_TYPE = "local";

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import mongoose from "mongoose";

const { config: cfg } = await import("../src/config/index.js");
cfg.mongoUri = process.env.MONGO_URI!;
cfg.env = "test";
const { connectDB } = await import("../src/db/connect.js");
const { seedUsers, login } = await import("../src/services/auth.service.js");
const { createTracking } = await import("../src/services/tracking.service.js");
const { nextJobSheetNumber, nextPifNumber } = await import("../src/services/sequence.js");
const { dumpDatabase } = await import("../src/services/backup.service.js");
const { collectionCounts, verifyBackup, wipeOperationalData } = await import("../src/services/goLiveWipe.service.js");
const { financialYear } = await import("../src/utils/numbers.js");
const { todayIst, addDaysYmd } = await import("../src/utils/dates.js");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ds-numbering-test-"));
const actor = { id: String(new mongoose.Types.ObjectId()), username: "RSOP" };
const request = (projectCode: string, jobSheetNumber?: string) =>
  createTracking(actor, {
    projectType: "SIGNAGE",
    details: {
      projectCode, date: todayIst(), client: `Client ${projectCode}`, jobSheetNumber, location: "RAMNAD", numberOfVehicles: 2,
      vehicleTypes: [{ code: "CENTRE_NO_ROOF", quantity: 2 }], fromDate: todayIst(), toDate: addDaysYmd(todayIst(), 3), arrivedBudget: 100,
    },
  }) as Promise<any>;
const db = () => mongoose.connection.db!;
const scratch = () => mongoose.connection.useDb("driver_settlement_test_numbering_verify").db!;

before(async () => {
  await connectDB();
  assert.match(mongoose.connection.name, /_test_/);
  await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
  await seedUsers();
});
after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("financial years count separately; 99999 is followed by 100000; simultaneous calls never repeat", async () => {
  const march = new Date("2027-03-31T23:59:00+05:30");
  const april = new Date("2027-04-01T00:00:00+05:30");
  assert.equal(await nextJobSheetNumber(march), "JS-00001/2026-27");
  assert.equal(await nextJobSheetNumber(april), "JS-00001/2027-28");
  assert.equal(await nextJobSheetNumber(march), "JS-00002/2026-27");
  await db().collection<{ _id: string; seq: number }>("counters").updateOne({ _id: "jobsheet:2027-28" }, { $set: { seq: 99998 } });
  assert.equal(await nextJobSheetNumber(april), "JS-99999/2027-28");
  assert.equal(await nextJobSheetNumber(april), "JS-100000/2027-28");
  const pifs = await Promise.all(Array.from({ length: 50 }, () => nextPifNumber()));
  assert.deepEqual([...pifs].sort(), Array.from({ length: 50 }, (_, i) => `PIF-${String(i + 1).padStart(5, "0")}`));
});

test("wipe: only after a verified backup; users and logins stay, numbering restarts at 1", async () => {
  await request("40000001");
  const users = await db().collection("users").find().sort({ _id: 1 }).toArray();
  const file = path.join(dir, "backup.json.gz");
  await dumpDatabase(db(), file);
  const live = await collectionCounts(db());
  await assert.rejects(verifyBackup(file, scratch(), { ...live, users: live.users + 1 }), /differs/);
  const other = path.join(dir, "other.json.gz");
  fs.writeFileSync(other, gzipSync('{"format":"something-else"}\n'));
  await assert.rejects(verifyBackup(other, scratch(), live), /Not a driver-settlement backup/);
  assert.ok((await verifyBackup(file, scratch(), live)).documents > 0);
  assert.deepEqual(await collectionCounts(scratch()), {}, "the scratch database is dropped");

  await wipeOperationalData(db());
  for (const [name, count] of Object.entries(await collectionCounts(db()))) assert.equal(count, name === "users" ? users.length : 0, name);
  assert.deepEqual(await db().collection("users").find().sort({ _id: 1 }).toArray(), users);
  assert.ok(await login("RSOP", "RSOP", "p1"));

  const first = await request("40000001", "MANUAL-1");
  assert.equal(first.details.jobSheetNumber, undefined, "a typed Job Sheet Number is ignored");
  assert.equal(first.vehicles[0].trackupNumber, `JS-00001/${financialYear()}`);
  assert.deepEqual(first.vehicles.map((v: any) => v.pifNumber), ["PIF-00001", "PIF-00002"]);
});

test("simultaneous requests get distinct PIF and Job Sheet numbers", async () => {
  const made = await Promise.all(Array.from({ length: 8 }, (_, i) => request(`4100000${i}`)));
  const vehicles = made.flatMap((p) => p.vehicles);
  assert.equal(new Set(vehicles.map((v: any) => v.pifNumber)).size, 16);
  assert.equal(new Set(vehicles.map((v: any) => v.trackupNumber)).size, 8);
});
