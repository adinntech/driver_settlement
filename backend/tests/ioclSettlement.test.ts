/* eslint-disable @typescript-eslint/no-explicit-any */
// IOCL fuel in the Final Settlement: suspense plus an automatic expense of the same amount. Own test database.
process.env.MONGO_URI = "mongodb://127.0.0.1:27017/driver_settlement_test_iocl_settlement";
process.env.JWT_SECRET = "test-secret";
for (const [r, p] of [["RBP", "p2"], ["RSOM", "p3"], ["RSA", "p4"], ["RSO", "p5"]]) {
  process.env[`${r}_USERNAME`] = r;
  process.env[`${r}_PASSWORD`] = p;
}

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import mongoose from "mongoose";
import "./dataEntryUser.js"; // DATA ENTRY MODE stays on
import { addReferences } from "./addReferences.js";

const { config: cfg } = await import("../src/config/index.js");
cfg.mongoUri = process.env.MONGO_URI!;
cfg.env = "test";
const { default: app } = await import("../src/app.js");
const { connectDB } = await import("../src/db/connect.js");
const { seedUsers } = await import("../src/services/auth.service.js");
const { seedDevData } = await import("../src/seed/devSeed.js");
const { SettlementPayment } = await import("../src/models/SettlementPayment.js");
const { IoclTransaction } = await import("../src/models/IoclTransaction.js");
const { AllotmentEvent, VehicleAllotment } = await import("../src/models/VehicleAllotment.js");
const { ioclFor } = await import("../src/services/iocl.service.js");
const { Driver } = await import("../src/models/Driver.js");

let server: Server;
let base = "";
const tok: Record<string, string> = {};
let tv = "";
let vehicleNo = "";
let day = "";
let first: any; // the form before any statement is uploaded
let id = "";

const api = async (role: string, method: string, url: string, body?: unknown) => {
  const res = await fetch(`${base}${url}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok[role]}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
};
const context = async () => (await api("RBP", "GET", `/settlements/projects/${tv}`)).body.data;
const sale = (txnId: string, amount: number | null, quantity: number, more: object = {}) =>
  IoclTransaction.create({ txnId, txnDate: day, txnTime: "23:30:00", txnType: "Sale", vehicleNo, product: "DIESEL", rsp: 100, quantity, amount, fileName: "t.xlsx", uploadedBy: "RSA", ...more });
const body = (c: any, key: string, more: object = {}) => ({
  fixedMileage: "8", onRoadDays: "5", perDaySalary: "9000", suspenseAmount: String(c.prefill.suspenseAmount), driverChangeAmount: c.prefill.driverChangeAmount, carriedAvailable: c.carried?.total, closingAvailable: c.closing?.total,
  ioclLitres: String(c.prefill.ioclLitres ?? ""), deductions: { previousSalary: String(c.prefill.driverChangeAmount) }, idempotencyKey: key, ...more,
});
const listed = async () => Object.fromEntries((await api("RSA", "GET", "/iocl?limit=100")).body.data.items.map((r: any) => [r.txnId, r.settlement]));

before(async () => {
  await connectDB();
  assert.match(mongoose.connection.name, /_test_/);
  await mongoose.connection.dropDatabase();
  await seedUsers();
  await seedDevData();
  await IoclTransaction.init();
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  for (const [role, password] of [["RBP", "p2"], ["RSOM", "p3"], ["RSA", "p4"], ["RSO", "p5"]]) {
    const r = await fetch(`${base}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role, username: role, password, workspace: "SIGNAGE" }) });
    tok[role] = ((await r.json()) as any).data.token;
  }
  const used = new Set((await SettlementPayment.distinct("trackingVehicle")).map(String));
  const held = new Set((await VehicleAllotment.distinct("trackingVehicle", { status: "ACTIVE" })).map(String));
  tv = (await api("RBP", "GET", "/settlements/projects?limit=100&kind=final")).body.data.items.map((x: any) => x.trackingVehicle).find((x: string) => !used.has(x) && held.has(x));
  first = await context();
  vehicleNo = first.vehicleNo.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  const a: any = await VehicleAllotment.findOne({ trackingVehicle: tv, status: "ACTIVE" }).lean();
  day = new Date(new Date(a.allottedAt).getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
  assert.equal(a.vehicleNo, vehicleNo);
});
after(async () => {
  server.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test("uploaded fuel of this vehicle and driver enters the form: suspense, expense amount and litres; nothing else does", async () => {
  assert.deepEqual(first.iocl, { amount: 0, litres: 0, count: 0 });
  await sale("T1", 1000.55, 10.5);
  await sale("T2", 500, 5);
  await sale("T3", null, 5); // amount not verified
  await sale("T4", 900, 0, { txnType: "Recharge" });
  await sale("T5", 700, 7, { vehicleNo: "ZZ99ZZ9999" });
  await sale("T6", 700, 7, { txnDate: "2001-01-01" }); // before the project
  const c = await context();
  assert.deepEqual(c.iocl, { amount: 1500.55, litres: 15.5, count: 2 });
  assert.equal(Math.round((c.prefill.suspenseAmount - first.prefill.suspenseAmount) * 100), 150055);
  assert.equal(c.prefill.ioclLitres, 15.5);
  assert.deepEqual(c.suspense.rows.filter((r: any) => r.source === "IOCL Data").map((r: any) => r.amount), [1000.55, 500]);
  assert.equal((await ioclFor(tv, String(new mongoose.Types.ObjectId()))).txnIds.length, 0, "another driver gets none");
});

test("saving: the server adds the expense, the Net is what it was without IOCL, a typed IOCL row or a stale form is refused", async () => {
  const c = await context();
  await addReferences((m, u, b) => api("RSA", m, u, b), tv);
  const url = `/settlements/projects/${tv}/final`;
  const stale = await api("RBP", "POST", url, body(first, "iocl-stale-1"));
  assert.equal(stale.status, 409, JSON.stringify(stale.body));
  const typed = await api("RBP", "POST", url, body(c, "iocl-typed-1", { expenses: [{ category: "FUEL", description: "iocl card", quantity: "1", cost: "1500.55" }] }));
  assert.equal(typed.status, 400);
  assert.match(typed.body.message, /added automatically/);

  const r = await api("RBP", "POST", url, body(c, "iocl-final-1", { expenses: [{ category: "TOLL", quantity: "1", cost: "100" }] }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  id = r.body.data._id;
  const d = r.body.data.data;
  assert.deepEqual(d.expenses.map((e: any) => [e.category, e.description, e.approved]), [["FUEL", "IOCL CARD", 1500.55], ["TOLL", null, 100]]);
  assert.deepEqual(d.iocl, { txnIds: ["T1", "T2"], amount: 1500.55, litres: 15.5 });
  const without = 5 * 9000 + 100 - first.prefill.suspenseAmount - first.prefill.driverChangeAmount - (d.carriedTotal ?? 0) - (d.previousClosing?.total ?? 0);
  assert.equal(Math.round(d.netAmount * 100), Math.round(without * 100));
  const l = await listed();
  assert.deepEqual([l.T1.state, l.T1.paymentNumber, l.T4], ["INCLUDED", r.body.data.paymentNumber, null]);
});

test("a later upload: a pending settlement takes it on edit, an approved one stays as approved", async () => {
  await sale("T7", 200, 2);
  assert.equal((await listed()).T7.state, "EDIT");
  const saved = (await api("RSO", "GET", `/settlements/${id}/suspense`)).body.data;
  assert.equal(saved.total, saved.saved, "the saved settlement still adds up");

  const e = (await api("RBP", "GET", `/settlements/${id}/edit-context`)).body.data;
  assert.equal(e.context.iocl.amount, 1700.55);
  const net = e.payment.data.netAmount;
  const r = await api("RBP", "POST", `/settlements/${id}/edit`, body(e.context, "x", { expenses: [{ category: "TOLL", quantity: "1", cost: "100" }], ioclLitres: "17.5", reason: "New IOCL statement", version: 1 }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.data.data.iocl.amount, r.body.data.data.expenses[0].approved, r.body.data.data.netAmount], [1700.55, 1700.55, net]);

  assert.equal((await api("RSO", "POST", `/settlements/${id}/approve`, { version: 2 })).status, 200);
  await sale("T8", 300, 3);
  assert.equal((await listed()).T8.state, "LATE");
  const after = (await api("RSO", "GET", `/settlements/${id}/suspense`)).body.data;
  assert.equal(after.total, after.saved);
  for (const file of ["suspense-excel", "suspense-pdf", "suspense-records-pdf"])
    assert.equal((await fetch(`${base}/settlements/${id}/${file}`, { headers: { Authorization: `Bearer ${tok.RSA}` } })).status, 200, file);
});

test("driver changes: fuel follows the driver of that moment, never one replaced before delivery, and is never charged twice", async () => {
  const a: any = await VehicleAllotment.findOne({ trackingVehicle: tv, status: "ACTIVE" }).lean();
  const now = String(a.driver);
  const old: any = await Driver.findOne({ _id: { $ne: a.driver } }).lean();
  const later = new Date(`${day}T23:45:00+05:30`);
  const event = (details: object) => AllotmentEvent.collection.insertOne({ allotment: a._id, trackingVehicle: a.trackingVehicle, action: "DRIVER_CHANGED", createdAt: new Date(), details: { from: { driverId: String(old._id) }, to: { driverId: now }, changedAt: later, ...details } } as any);
  const before = await event({ beforeDelivery: true });
  assert.equal((await ioclFor(tv, String(old._id))).txnIds.length, 0, "never drove it");
  assert.equal((await ioclFor(tv, now)).txnIds.length, 4);
  await AllotmentEvent.collection.deleteOne({ _id: before.insertedId });
  await event({});
  // T1, T2 and T7 are on the current driver's settlement already
  assert.deepEqual((await ioclFor(tv, String(old._id))).txnIds, ["T8"]);
});
