/* eslint-disable @typescript-eslint/no-explicit-any */
process.env.MONGO_URI = "mongodb://127.0.0.1:27017/driver_settlement_test_old_driver_codes";
process.env.JWT_SECRET = "test-secret";
process.env.STORAGE_TYPE = "local";

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import mongoose from "mongoose";

// SAFETY: app modules are imported dynamically after the config points at the throw-away test database.
const { config: cfg } = await import("../src/config/index.js");
cfg.mongoUri = "mongodb://127.0.0.1:27017/driver_settlement_test_old_driver_codes";
const { connectDB } = await import("../src/db/connect.js");
const { Driver } = await import("../src/models/Driver.js");
const { applyOldCodes, loadOldCodePlan, normalizeDriverName, planOldCodes, readOldCodeRows } = await import("../src/services/oldDriverCode.service.js");
const { listDrivers } = await import("../src/services/driver.service.js");

await connectDB();
assert.match(mongoose.connection.name, /_test_/, "refusing to drop a non-test database");
await mongoose.connection.dropDatabase();
await Driver.init();

const REAL_SHEET = path.resolve(import.meta.dirname, "../../assets/SIGNAGE-DRIVER LIST.xlsx");
// a small workbook in the same layout (one row per location, like the real list)
const SHEET = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "oldcodes-")), "list.xlsx");
{
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Sheet1");
  ws.addRow(["Driver ID No.", "Driver Name", "Location", "Mobile No."]);
  for (const [code, name] of [["DR-0093", "SIVAPANDIAN P"], ["DR-0099", "RAJESH C"], ["DR-2261", "MOHAN -SS"], ["DR-3829", "SG-RAJA"], ["DR-3828", "SG-RAJAPRIYAN"], ["DR-3837", "SG-KARTHI N"], ["DR-3837", "SG-PRAKASH"]])
    for (const loc of ["Signage", "Signage - Remark"]) ws.addRow([code, name, loc, 9000000000]);
  await wb.xlsx.writeFile(SHEET);
}
let phone = 7000000000;
const mk = (driverName: string, driverNumber: string, over: Record<string, unknown> = {}) =>
  Driver.create({ driverName, driverNumber, driverType: "COMPANY_DRIVER", mobileNumber: `+91 ${phone}`, mobileDigits: String(phone++), createdBy: "T", updatedBy: "T", ...over }) as Promise<any>;

test("names compare case-insensitively with spaces / hyphens normalised; prefixes are never stripped", () => {
  assert.equal(normalizeDriverName("  sg-karthi   n "), normalizeDriverName("SG KARTHI N"));
  assert.equal(normalizeDriverName("DR-SELVAKUMAR -V"), normalizeDriverName("dr selvakumar-v"));
  assert.notEqual(normalizeDriverName("SG-RAJA"), normalizeDriverName("RAJA"));
});

test("the sheet is read once per name + code (one row per location collapses); DR-3837 stays on both names", async () => {
  const rows = await readOldCodeRows(SHEET);
  assert.equal(rows.length, 7);
  const of = (n: string) => rows.filter((r) => r.name === n).map((r) => r.code);
  assert.deepEqual(of("SG-KARTHI N"), ["DR-3837"]);
  assert.deepEqual(of("SG-PRAKASH"), ["DR-3837"]);
  assert.deepEqual(of("SIVAPANDIAN P"), ["DR-0093"]);
});

test("the real driver list (when present): 26 names, DR-3837 on SG-KARTHI N and SG-PRAKASH", { skip: !fs.existsSync(REAL_SHEET) }, async () => {
  const rows = await readOldCodeRows(REAL_SHEET);
  assert.equal(rows.length, 26);
  assert.deepEqual(rows.filter((r) => r.code === "DR-3837").map((r) => r.name).sort(), ["SG-KARTHI N", "SG-PRAKASH"]);
});

test("matching by name: correct code per driver, duplicate code on both names, unmatched / ambiguous untouched, nothing else changes", async () => {
  const karthi = await mk("sg-karthi  n", "DR-0034");
  const prakash = await mk("SG-PRAKASH", "DR-0035");
  const siva = await mk("Sivapandian P", "DR-0036", { availability: { status: "AVAILABLE" } });
  const twinA = await mk("MOHAN -SS", "DR-0037");
  const twinB = await mk("mohan ss", "DR-0038");
  const other = await mk("Someone Else", "DR-0039");
  const keepsOwn = await mk("RAJESH C", "DR-0040", { oldDriverCode: "DR-9999" });
  const before = await Driver.find({}).sort({ driverNumber: 1 }).lean();

  const plan = await loadOldCodePlan(SHEET);
  assert.deepEqual(plan.matched.map((m) => [m.driverNumber, m.code]).sort(), [["DR-0034", "DR-3837"], ["DR-0035", "DR-3837"], ["DR-0036", "DR-0093"]]);
  assert.ok(plan.ambiguous.some((a) => a.name === "MOHAN -SS" && /2 drivers/.test(a.reason)));
  assert.ok(plan.ambiguous.some((a) => a.name === "RAJESH C" && /already has old code DR-9999/.test(a.reason)));
  assert.ok(plan.unmatched.some((u) => u.name === "SG-RAJA")); // "SG-RAJA" never matches "SG-RAJAPRIYAN" or "RAJA"

  assert.equal(await applyOldCodes(plan), 3);
  assert.equal(await applyOldCodes(plan), 0); // idempotent
  const get = async (id: unknown) => (await Driver.findById(id).lean()) as any;
  assert.equal((await get(karthi._id)).oldDriverCode, "DR-3837");
  assert.equal((await get(prakash._id)).oldDriverCode, "DR-3837");
  assert.equal((await get(siva._id)).oldDriverCode, "DR-0093");
  for (const d of [twinA, twinB, other]) assert.equal((await get(d._id)).oldDriverCode, undefined);
  assert.equal((await get(keepsOwn._id)).oldDriverCode, "DR-9999");

  // only oldDriverCode was written: the sequential Driver No, names, mobiles, availability and timestamps are as before
  const after = await Driver.find({}).sort({ driverNumber: 1 }).lean();
  for (let i = 0; i < before.length; i++) {
    const { oldDriverCode: _o, ...rest } = after[i] as any; // eslint-disable-line @typescript-eslint/no-unused-vars
    const { oldDriverCode: _p, ...was } = before[i] as any; // eslint-disable-line @typescript-eslint/no-unused-vars
    assert.deepEqual(rest, was);
  }
});

test("the list API returns oldDriverCode and the search finds it; Driver No search still works", async () => {
  const list: any = await listDrivers({ q: "DR-3837", page: 1, limit: 10 } as any);
  assert.deepEqual(list.items.map((d: any) => d.driverNumber).sort(), ["DR-0034", "DR-0035"]);
  assert.ok(list.items.every((d: any) => d.oldDriverCode === "DR-3837"));
  const byNo: any = await listDrivers({ q: "DR-0036", page: 1, limit: 10 } as any);
  assert.deepEqual(byNo.items.map((d: any) => d.driverNumber), ["DR-0036"]);
  assert.equal(byNo.items[0].oldDriverCode, "DR-0093");
});

test("planOldCodes leaves drivers without a name match without a code", () => {
  const plan = planOldCodes([{ code: "DR-1", name: "Nobody" }], [{ _id: "1", driverName: "Somebody" }]);
  assert.deepEqual([plan.matched.length, plan.unmatched.length, plan.ambiguous.length], [0, 1, 0]);
});

test.after(async () => { await mongoose.disconnect(); });
