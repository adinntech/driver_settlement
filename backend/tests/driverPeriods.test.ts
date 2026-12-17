/* eslint-disable @typescript-eslint/no-explicit-any */
// Change Driver in the middle of a campaign: each driver settles their own days, salary and suspense. Own test database.
process.env.ROADSHOW = "on";
process.env.MONGO_URI = "mongodb://127.0.0.1:27017/driver_settlement_test_driver_periods";
process.env.JWT_SECRET = "test-secret";
for (const [r, p] of [["RBP", "p2"], ["RSOM", "p3"], ["RSA", "p4"], ["RSO", "p5"]]) {
  process.env[`${r}_USERNAME`] = r;
  process.env[`${r}_PASSWORD`] = p;
}
process.env.STORAGE_TYPE = "local";

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import mongoose from "mongoose";
import "./dataEntryUser.js"; // DATA ENTRY MODE stays on

const { config: cfg } = await import("../src/config/index.js");
cfg.mongoUri = process.env.MONGO_URI!;
cfg.env = "test";
const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), "ds-driver-periods-test-"));
cfg.storage.localDir = storageDir;
const { default: app } = await import("../src/app.js");
const { connectDB } = await import("../src/db/connect.js");
const { seedUsers } = await import("../src/services/auth.service.js");
const { seedDevData } = await import("../src/seed/devSeed.js");
const { SettlementPayment } = await import("../src/models/SettlementPayment.js");
const { AllotmentEvent } = await import("../src/models/VehicleAllotment.js");
const { pendingDriverChange } = await import("../src/services/driverChangeDeduction.js");
const { splitPeriods, summarise } = await import("../src/services/driverPeriods.js");
const { dataEntry } = await import("../src/config/dataEntry.js");

const oid = (v?: string) => new mongoose.Types.ObjectId(v);
const ev = (from: string, to: string, day: string, completedDay?: boolean) => ({ details: { from: { driverId: from }, to: { driverId: to }, changedAt: new Date(`${day}T10:00:00+05:30`), completedDay } });
const split = (events: any[]) => Object.fromEntries([...splitPeriods(events, "2026-12-01", "2026-12-30")].map(([d, r]) => [d, r.map((x) => `${x.from.slice(8)}-${x.to.slice(8)}`).join(",")]));

test("the day of the change goes to whoever completed it", () => {
  assert.deepEqual(split([ev("A", "B", "2026-12-15", true)]), { A: "01-15", B: "16-30" });
  assert.deepEqual(split([ev("A", "B", "2026-12-15", false)]), { A: "01-14", B: "15-30" });
  assert.deepEqual(split([ev("A", "B", "2026-12-15")]), { A: "01-15", B: "16-30" }, "changes recorded before the question");
});

test("several changes, a driver coming back, and changes outside the campaign", () => {
  assert.deepEqual(split([ev("A", "B", "2026-12-10"), ev("B", "C", "2026-12-20")]), { A: "01-10", B: "11-20", C: "21-30" });
  assert.deepEqual(split([ev("A", "B", "2026-12-10"), ev("B", "A", "2026-12-20")]), { A: "01-10,21-30", B: "11-20" });
  assert.deepEqual(split([ev("A", "B", "2026-12-01", false)]), { B: "01-30" }, "changed on the first day before working it");
  assert.deepEqual(split([ev("A", "B", "2026-11-20")]), { B: "01-30" });
  assert.deepEqual(split([ev("A", "B", "2027-01-05")]), { A: "01-30" });
});

test("days follow the Sunday rule", () => {
  const r = [{ from: "2026-12-01", to: "2026-12-15" }]; // two Sundays: 6 and 13
  assert.deepEqual([summarise(r, false).days, summarise(r, true).days], [15, 13]);
});

let server: Server;
let base = "";
const tok: Record<string, string> = {};
let tv = "", B = "";
const A = String(oid());

async function api(role: string, method: string, url: string, body?: unknown) {
  const res = await fetch(`${base}${url}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok[role]}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
}
const context = async (driver?: string) => (await api("RBP", "GET", `/settlements/projects/${tv}${driver ? `?driver=${driver}` : ""}`)).body.data;
const paid = (driver: string, amount: number, day: string) => SettlementPayment.collection.insertOne({
  trackingVehicle: oid(tv), driver: oid(driver), category: "DAILY", status: "COMPLETED", version: 1, paymentNumber: `T-${driver}`, idempotencyKey: `t-${driver}`,
  fromDate: day, toDate: day, amount, data: { salaryAdvance: amount, totalPayable: amount }, completion: { paymentDate: day, paymentMode: "CASH", referenceNumber: `UTR-${driver}` },
});
const body = (ctx: any, key: string, extra: Record<string, unknown> = {}) => ({
  fixedMileage: "8", perDaySalary: "600", perDayFood: "200",
  onRoadDays: String(ctx.driverPeriod.weekdays), onRoadSundays: String(ctx.driverPeriod.sundays),
  suspenseAmount: String(ctx.prefill.suspenseAmount), driverChangeAmount: ctx.prefill.driverChangeAmount, carriedAvailable: ctx.carried.total, idempotencyKey: key, ...extra,
});

before(async () => {
  await connectDB();
  assert.match(mongoose.connection.name, /_test_/);
  await mongoose.connection.dropDatabase();
  await seedUsers();
  await seedDevData();
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  for (const [role, password] of [["RBP", "p2"], ["RSOM", "p3"], ["RSA", "p4"], ["RSO", "p5"]]) {
    const r = await fetch(`${base}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role, username: role, password }) });
    tok[role] = ((await r.json()) as any).data.token;
  }
  const db = mongoose.connection.db!;
  const used = new Set((await SettlementPayment.distinct("trackingVehicle")).map(String));
  const projects = (await api("RBP", "GET", "/settlements/projects?limit=100")).body.data.items;
  let allot: any;
  for (const p of projects.filter((x: any) => !used.has(x.trackingVehicle))) {
    allot = await db.collection("vehicleallotments").findOne({ trackingVehicle: oid(p.trackingVehicle), status: "ACTIVE" });
    if (allot?.driver && !(await pendingDriverChange(String(allot.driver))).amount && !(await api("RBP", "GET", `/settlements/projects/${p.trackingVehicle}`)).body.data.prefill.suspenseAmount) { tv = p.trackingVehicle; B = String(allot.driver); break; }
  }
  assert.ok(tv);
  await db.collection("trackingprojects").updateOne({ _id: allot.project }, { $set: {
    "details.startDate": "2026-12-01", "details.endDate": "2026-12-30", "details.numberOfDays": 30, "details.sundayHalt": "NO",
    "details.fromDate": "2026-12-01", "details.toDate": "2026-12-30", "details.totalDaysOfWork": 30,
  } });
  await db.collection("drivers").insertOne({ _id: oid(A), driverNumber: "TEST-A", driverName: "Driver A", mobileNumber: "9000000001" });
  await AllotmentEvent.create({ allotment: allot._id, action: "DRIVER_CHANGED", username: "RBP", details: { from: { driverId: A, driverNumber: "TEST-A", driverName: "Driver A" }, to: { driverId: B }, changedAt: new Date("2026-12-15T18:00:00+05:30"), completedDay: true } });
  await paid(A, 15000, "2026-12-05");
  await paid(B, 3000, "2026-12-20");
});
after(async () => {
  server.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  fs.rmSync(storageDir, { recursive: true, force: true });
});

test("both drivers are offered for the project vehicle; an unrelated driver is not", async () => {
  const rows = (await api("RBP", "GET", "/settlements/projects?kind=final&limit=100")).body.data.items.filter((x: any) => x.trackingVehicle === tv);
  assert.deepEqual(rows.map((x: any) => [x.driverId, x.replaced]), [[undefined, undefined], [A, true]]);
  assert.equal((await api("RBP", "GET", `/settlements/projects/${tv}?driver=${oid()}`)).status, 409);
});

test("each driver's form has their own days and their own suspense", async () => {
  const a = await context(A), b = await context();
  assert.deepEqual([a.driverName, a.replaced, a.campaign.fromDate, a.campaign.toDate, a.driverPeriod.days, a.prefill.suspenseAmount], ["Driver A", true, "2026-12-01", "2026-12-15", 15, 15000]);
  assert.deepEqual([b.replaced, b.campaign.fromDate, b.campaign.toDate, b.driverPeriod.days, b.prefill.suspenseAmount], [false, "2026-12-16", "2026-12-30", 15, 3000]);
});

test("daily payments of a driver stay inside that driver's period", async () => {
  const post = (fromDate: string) => api("RBP", "POST", `/settlements/projects/${tv}/daily`, { driverId: A, fromDate, toDate: fromDate, foodAmount: "100", idempotencyKey: `daily-${fromDate}` });
  dataEntry.enabled = false;
  try {
    const out = await post("2026-12-20");
    assert.equal(out.status, 400, JSON.stringify(out.body));
    assert.match(out.body.message, /To Date cannot be after/);
  } finally {
    dataEntry.enabled = true;
  }
});

test("Driver A: days beyond the period are refused; leave can reduce them; suspense above the salary makes a negative net (no excess)", async () => {
  const ctx = await context(A);
  const url = `/settlements/projects/${tv}/final`;
  const over = await api("RBP", "POST", url, body(ctx, "period-over-1", { driverId: A, onRoadDays: "20", onRoadSundays: "" }));
  assert.equal(over.status, 400, JSON.stringify(over.body));
  const wide = await api("RBP", "POST", url, body(ctx, "period-wide-1", { driverId: A, campaignTo: "2026-12-30" }));
  assert.equal(wide.status, 400);
  assert.match(wide.body.message, /worked on this vehicle from 2026-12-01 to 2026-12-15/);
  const saved = await api("RBP", "POST", url, body(ctx, "period-good-1", { driverId: A }));
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  const d = saved.body.data;
  assert.deepEqual([d.driverName, d.fromDate, d.toDate, d.data.gross, d.data.netAmount, d.data.suspenseExcess], ["Driver A", "2026-12-01", "2026-12-15", 12000, -3000, undefined]);
});

test("Driver B: own 15 days and own suspense, unaffected by A's excess", async () => {
  const ctx = await context();
  assert.equal(ctx.carried.total, 0);
  const saved = await api("RBP", "POST", `/settlements/projects/${tv}/final`, body(ctx, "period-good-2"));
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  const d = saved.body.data.data;
  assert.deepEqual([d.gross, d.suspenseAmount, d.netAmount], [12000, 3000, 9000]);
  const left = (await api("RBP", "GET", "/settlements/projects?kind=final&limit=100")).body.data.items.filter((x: any) => x.trackingVehicle === tv);
  assert.deepEqual(left, [], "both are settled");
});

test("A's negative net leaves no suspense excess; it is A's pending closing balance (positive), and never B's", async () => {
  const { openSources } = await import("../src/services/suspenseLedger.js");
  const { openClosingSources } = await import("../src/services/closingBalance.js");
  assert.deepEqual(await openSources(A), []);
  assert.deepEqual(await openSources(B), []);
  assert.equal((await openClosingSources(A)).total, 3000); // saved with a net of -3,000: pending as a positive amount
  assert.equal((await openClosingSources(B)).total, 0);
});
