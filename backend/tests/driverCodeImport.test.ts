/* eslint-disable @typescript-eslint/no-explicit-any */
process.env.MONGO_URI = "mongodb://127.0.0.1:27017/driver_settlement_test_driver_code_import";
process.env.JWT_SECRET = "test-secret";

import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import ExcelJS from "exceljs";
import mongoose from "mongoose";

// SAFETY: modules are imported dynamically after the config points at the throw-away test database.
const { config: cfg } = await import("../src/config/index.js");
cfg.mongoUri = "mongodb://127.0.0.1:27017/driver_settlement_test_driver_code_import";
const { connectDB } = await import("../src/db/connect.js");
const { Driver, DriverHistory } = await import("../src/models/Driver.js");
const { dataEntry } = await import("../src/config/dataEntry.js");
/** Runs the block under PRODUCTION MODE rules (saved details locked), then restores data entry mode. */
const production = async (run: () => Promise<unknown>) => {
  dataEntry.enabled = false;
  try { await run(); } finally { dataEntry.enabled = true; }
};
const { createDriver, updateDriver } = await import("../src/services/driver.service.js");
const { submitAdvance } = await import("../src/services/advance.service.js");
const { planDriverCodeClear, clearDriverCodes } = await import("../src/services/driverCodeClear.service.js");
const { readDriverCodeFile, planDriverCodeImport, runDriverCodeImport, summarize } = await import("../src/services/driverCodeImport.service.js");

test("setup: the old unique indexes are replaced by ones that skip blanks", async () => {
  // no automatic index builds: one still running in the background would race with the old indexes created below
  await mongoose.connect(cfg.mongoUri, { autoIndex: false, autoCreate: false });
  assert.match(mongoose.connection.name, /_test_/, "refusing to drop a non-test database");
  await mongoose.connection.dropDatabase();
  const drivers = mongoose.connection.collection("drivers");
  await drivers.createIndex({ mobileDigits: 1 }, { unique: true });
  await drivers.createIndex({ driverNumber: 1 }, { unique: true });
  await mongoose.disconnect();
  await connectDB();
  await Driver.createIndexes();
  await DriverHistory.createIndexes();
  const indexes = await Driver.collection.indexes();
  for (const name of ["mobileDigits_1", "driverNumber_1"]) assert.ok(indexes.find((i) => i.name === name)?.partialFilterExpression, name);
});

// a failed test must never leave the connection open: the test run would hang instead of failing
test.after(() => mongoose.disconnect());

const file = path.join(os.tmpdir(), `driver-code-import-${process.pid}.xlsx`);
const write = async (rows: unknown[][]) => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Driver Import");
  ws.addRows([["Driver Code", "Driver Name", "Mobile Number", "Salary"], ...rows]);
  await wb.xlsx.writeFile(file);
};

test("import: three columns only, incomplete rows kept blank, conflicts reported, nothing overwritten, re-run inserts nothing", async () => {
  await createDriver({ driverName: "Saved One", driverType: "ACTING_DRIVER", mobileNumber: "9000000001", availability: { status: "AVAILABLE", availableFromDate: "2026-01-01", availableFromTime: "09:00" } }, "RBP");
  const saved: any = await Driver.findOne().lean();
  await write([
    ["DR- 3723", "KARTHIK-A", "9025828242", 999],
    ["DR-3827", "SG-KANNAN"],
    ["DR-3828", "SG-RAJAPRIYAN"],
    [null, "SG-MANIKKAM"],
    [null, "SG-RAJA"],
    [saved.driverNumber, "Clash Code", "9000000002"],
    ["DR-4000", "Clash Mobile", "9000000001"],
    ["DR-4001", "Twin A", "9000000003"],
    ["DR-4002", "Twin B", 9000000003],
    ["DR-4003", "Bad Mobile", "123"],
  ]);
  const plan = await planDriverCodeImport(await readDriverCodeFile(file));
  assert.deepEqual(summarize(plan), { total: 10, ready: 5, incomplete: 4, conflicts: 4, invalid: 1 });
  assert.equal(await Driver.countDocuments(), 1); // the preview writes nothing
  const r = await runDriverCodeImport(plan, "RBP");
  assert.equal(r.imported.length, 5);
  assert.equal(r.failed.length, 5);
  const k: any = await Driver.findOne({ driverNumber: "DR-3723" }).lean();
  assert.deepEqual([k.mobileNumber, k.mobileDigits, k.driverType ?? null, k.salary], ["+91 9025828242", "9025828242", null, 0]);
  const m: any = await Driver.findOne({ driverName: "SG-MANIKKAM" }).lean();
  assert.equal(m.driverNumber, undefined);
  assert.equal(m.mobileNumber ?? null, null);
  assert.deepEqual(await Driver.findById(saved._id).lean(), saved);
  const again = await runDriverCodeImport(await planDriverCodeImport(await readDriverCodeFile(file)), "RBP");
  assert.equal(again.imported.length, 0);
  assert.equal(await Driver.countDocuments(), 6);
  await fs.rm(file, { force: true });
});

test("manual add still requires driver type and mobile", async () => {
  await assert.rejects(createDriver({ driverName: "No Details" }, "RBP"), /Driver type is required; Mobile number is required/);
});

test("edit (production mode): blank details can be filled once, then they are locked; duplicates still refused", () => production(async () => {
  const d: any = await Driver.findOne({ driverNumber: "DR-3827" }).lean();
  const id = String(d._id);
  const bank: any = await updateDriver(id, { bankName: "Indian Bank" }, "RBP"); // still incomplete
  assert.equal(bank.bankName, "Indian Bank");
  await assert.rejects(updateDriver(id, { mobileNumber: "9000000001" }, "RBP"), /already exists/);
  await assert.rejects(updateDriver(id, { driverName: "Renamed" }, "RBP"), /locked after saving.*Name/);
  const u: any = await updateDriver(id, { mobileNumber: "9000000009", driverType: "ACTING_DRIVER", salary: 500 }, "RBP");
  assert.deepEqual([u.mobileDigits, u.driverType, u.salary, u.driverNumber], ["9000000009", "ACTING_DRIVER", 500, "DR-3827"]);
  for (const over of [{ mobileNumber: "9000000010" }, { mobileNumber: "" }, { driverType: "COMPANY_DRIVER" }, { salary: 600 }])
    await assert.rejects(updateDriver(id, over, "RBP"), /locked after saving|required/);
}));

test("production mode: drivers added normally keep the full lock, blank details included", () => production(async () => {
  const d: any = await Driver.findOne({ driverName: "Saved One" }).lean();
  assert.equal(d.codeImport, undefined);
  for (const over of [{ address: "New address" }, { salary: 100 }, { licenceType: "LMV" }])
    await assert.rejects(updateDriver(String(d._id), over, "RBP"), /locked after saving/);
}));

test("a missing Driver Code stays blank until entered once; a generated one can be cleared", async () => {
  const m: any = await Driver.findOne({ driverName: "SG-MANIKKAM" }).lean();
  const id = String(m._id);
  await assert.rejects(submitAdvance(id, { workingDays: 10, idempotencyKey: "key-12345678901234567890" }, "RBP"), /Driver Code/);
  await assert.rejects(updateDriver(id, { driverNumber: "123" }, "RBP"), /DR-1234 format/);
  await assert.rejects(updateDriver(id, { driverNumber: "DR-3723" }, "RBP"), /already exists/);
  const u: any = await updateDriver(id, { driverNumber: "dr- 5555" }, "RBP");
  assert.equal(u.driverNumber, "DR-5555");
  await assert.rejects(updateDriver(id, { driverNumber: "DR-6666" }, "RBP"), /No changes/);
  const plan = await planDriverCodeClear(["DR-5555"]);
  assert.equal(plan[0].error, null);
  await clearDriverCodes(plan, "RBP");
  assert.equal(((await Driver.findById(id).lean()) as any).driverNumber, undefined);
  const manual: any = await Driver.findOne({ driverName: "Saved One" }).lean();
  assert.equal((await planDriverCodeClear([manual.driverNumber]))[0].error, "Not an imported driver");
});

test("cleanup", async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
