/* eslint-disable @typescript-eslint/no-explicit-any */
// RSA Monitoring: driver list, campaign history, filters, outstanding payments and access.
process.env.ROADSHOW = "on";
process.env.MONGO_URI = "mongodb://127.0.0.1:27017/driver_settlement_test_monitoring";
process.env.JWT_SECRET = "test-secret";
for (const [r, p] of [["RBP", "p2"], ["RSA", "p4"], ["RSO", "p5"]]) {
  process.env[`${r}_USERNAME`] = r;
  process.env[`${r}_PASSWORD`] = p;
}

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import mongoose from "mongoose";
import ExcelJS from "exceljs";

const { config: cfg } = await import("../src/config/index.js");
cfg.mongoUri = process.env.MONGO_URI!;
cfg.env = "test";
const { default: app } = await import("../src/app.js");
const { connectDB } = await import("../src/db/connect.js");
const { seedUsers } = await import("../src/services/auth.service.js");
const { Driver } = await import("../src/models/Driver.js");
const { Vehicle } = await import("../src/models/Vehicle.js");
const { TrackingProject } = await import("../src/models/TrackingProject.js");
const { VehicleAllotment, AllotmentEvent } = await import("../src/models/VehicleAllotment.js");
const { SettlementPayment } = await import("../src/models/SettlementPayment.js");

const oid = () => new mongoose.Types.ObjectId();
let server: Server;
let base = "";
const tok: Record<string, string> = {};
let ravi: any, mani: any, idle: any, v1: any, v2: any, v3: any;
const ids: Record<string, string> = {};

async function get(url: string, role: string | null = "RSA") {
  const res = await fetch(`${base}${url}`, { headers: role ? { Authorization: `Bearer ${tok[role]}` } : {} });
  return { status: res.status, body: (await res.json()) as any };
}
const history = async (driver: any, query = "") => (await get(`/monitoring/drivers/${driver._id}${query}`)).body.data;

async function campaign(name: string, from: string, to: string) {
  return TrackingProject.create({ projectType: "SIGNAGE", clientName: `${name} Client`, vehicleCount: 1, details: { fromDate: from, toDate: to }, createdBy: oid(), createdByName: "RSOP" });
}
async function allot(project: any, name: string, tv: any, vehicle: any, driver: any, extra: Record<string, unknown> = {}) {
  return VehicleAllotment.create({
    vehicle: vehicle._id, vehicleNo: vehicle.vehicleNo, project: project._id, trackingVehicle: tv, trackupNumber: `TR-${name}`, pifNumber: `PIF-${name}`, projectName: name,
    clientName: `${name} Client`, projectType: "SIGNAGE", allottedAt: new Date(`${project.details.fromDate}T09:00:00+05:30`), status: "RELEASED",
    driver: driver._id, driverNumber: driver.driverNumber, driverName: driver.driverName, createdBy: "RBP", updatedBy: "RBP", ...extra,
  });
}
let seq = 0;
async function pay(a: any, driver: any, status: string, amount: number, from: string, to: string, category = "DAILY") {
  seq += 1;
  const doc: any = await SettlementPayment.create({
    paymentNumber: `T-${seq}`, category, status, project: a.project, trackingVehicle: a.trackingVehicle, allotment: a._id, budget: oid(), vehicle: a.vehicle, driver: driver._id,
    trackupNumber: a.trackupNumber, pifNumber: a.pifNumber, jsNumber: a.trackupNumber, clientName: a.clientName, projectType: "SIGNAGE", vehicleNo: a.vehicleNo,
    driverName: driver.driverName, fromDate: from, toDate: to, amount, data: {}, submittedBy: "RBP", submittedAt: new Date(`${to}T10:00:00+05:30`), idempotencyKey: `k${seq}`,
    ...(status === "COMPLETED" ? { completion: { paymentDate: to, paymentMode: "CASH", completedBy: "RSA", completedAt: new Date() } } : {}),
  });
  return String(doc._id);
}

before(async () => {
  await connectDB();
  assert.match(mongoose.connection.name, /_test_/);
  await mongoose.connection.dropDatabase();
  await seedUsers();
  [v1, v2, v3] = await Vehicle.create(["TN01AA0001", "TN02BB0002", "TN03CC0003"].map((vehicleNo) => ({ vehicleNo, status: "ACTIVE", createdBy: "RBP", updatedBy: "RBP" })));
  [ravi, mani, idle] = await Driver.create(["Ravi", "Mani", "Idle"].map((driverName, i) => ({ driverNumber: `DR-900${i}`, driverName, driverType: "ACTING_DRIVER", mobileNumber: `+91 900000000${i}`, mobileDigits: `900000000${i}`, createdBy: "RBP", updatedBy: "RBP" })));

  // Alpha (January): Ravi drove V1, then the vehicle was replaced by V2 on the same project vehicle
  const alpha = await campaign("Alpha", "2026-01-01", "2026-01-31");
  const alphaTv = oid();
  const a1: any = await allot(alpha, "Alpha", alphaTv, v1, ravi, { status: "CHANGED" });
  const a2: any = await allot(alpha, "Alpha", alphaTv, v2, ravi, {
    allottedAt: new Date("2026-01-15T09:00:00+05:30"), changedAt: new Date("2026-01-15T09:00:00+05:30"), previousAllotment: a1._id, driverAssignedAt: a1.allottedAt,
  });
  await VehicleAllotment.updateOne({ _id: a1._id }, { replacedBy: a2._id });
  // Beta (March): Ravi started, Mani replaced him: the allotment now carries Mani only, Ravi is known from its events
  const beta = await campaign("Beta", "2026-03-01", "2026-03-31");
  const b: any = await allot(beta, "Beta", oid(), v3, mani);
  await AllotmentEvent.create({ allotment: b._id, action: "DRIVER_CHANGED", username: "RBP", details: { from: { driverId: String(ravi._id) }, to: { driverId: String(mani._id) }, changedAt: new Date("2026-03-10T09:00:00+05:30") } });

  ids.paid = await pay(a1, ravi, "COMPLETED", 1000, "2026-01-02", "2026-01-02");
  ids.pending = await pay(a2, ravi, "PENDING", 200.1, "2026-01-20", "2026-01-20");
  ids.approved = await pay(a2, ravi, "APPROVED", 300.2, "2026-01-01", "2026-01-31", "FINAL");
  ids.rejected = await pay(a2, ravi, "REJECTED", 5000, "2026-01-21", "2026-01-21");
  ids.beta = await pay(b, ravi, "APPROVED", 400, "2026-03-05", "2026-03-05");
  ids.mani = await pay(b, mani, "PENDING", 999, "2026-03-12", "2026-03-12");

  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  for (const [role, password] of [["RBP", "p2"], ["RSA", "p4"], ["RSO", "p5"]]) {
    const r = await fetch(`${base}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role, username: role, password }) });
    tok[role] = ((await r.json()) as any).data.token;
  }
});
after(async () => {
  server.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test("only RSA may use Monitoring", async () => {
  for (const url of ["/monitoring/drivers", `/monitoring/drivers/${ravi._id}`, "/monitoring/vehicles"]) {
    assert.equal((await get(url, null)).status, 401, url);
    for (const role of ["RBP", "RSO"]) assert.equal((await get(url, role)).status, 403, `${role} ${url}`);
    assert.equal((await get(url)).status, 200, url);
  }
});

test("history: every campaign once, in order, with all its vehicles, including one the driver was replaced on", async () => {
  const h = await history(ravi);
  assert.deepEqual(h.timeline.map((e: any) => e.projectName), ["Alpha", "Beta"]);
  assert.deepEqual(h.timeline[0].vehicles.map((v: any) => v.vehicleNo), ["TN01AA0001", "TN02BB0002"]);
  assert.deepEqual([h.timeline[0].startDate, h.timeline[0].endDate, h.timeline[0].campaignStatus, h.timeline[0].jsNumber], ["2026-01-01", "2026-01-31", "ENDED", "TR-Alpha"]);
  assert.deepEqual(h.timeline[0].vehicles.map((v: any) => [v.assignedFrom, v.assignedTo]).slice(0, 1), [["2026-01-01", "2026-01-15"]], "the replaced vehicle ends on the replacement date");
  assert.equal(h.timeline[0].vehicles[1].assignedFrom, "2026-01-15", "the replacement starts then, not at the carried-over assignment");
  assert.equal(h.timeline[1].vehicles[0].assignedTo, "2026-03-10");
  assert.deepEqual(h.timeline[1].payments.map((p: any) => p._id), [ids.beta], "another driver's payment is not shown");
});

test("a timeline payment opens exactly that saved payment", async () => {
  const p = (await history(ravi)).timeline[1].payments[0];
  const d = (await get(`/settlements/${p._id}`)).body.data;
  assert.deepEqual([d.paymentNumber, d.amount, d.driverName, d.vehicleNo], [p.paymentNumber, 400, "Ravi", "TN03CC0003"]);
});

test("date and vehicle filters apply to the timeline and the driver list", async () => {
  const names = async (q: string) => (await history(ravi, q)).timeline.map((e: any) => e.projectName);
  assert.deepEqual(await names("?from=2026-01-31&to=2026-02-28"), ["Alpha"]); // overlaps by one day
  assert.deepEqual(await names("?from=2026-02-01&to=2026-02-28"), []);
  assert.deepEqual(await names("?from=2026-02-01"), ["Beta"]);
  assert.deepEqual(await names(`?vehicle=${v1._id}`), ["Alpha"]);
  assert.deepEqual(await names(`?vehicle=${v3._id}&to=2026-01-31`), []);
  const drivers = async (q: string) => (await get(`/monitoring/drivers${q}`)).body.data.items.map((d: any) => d.driverName);
  assert.deepEqual(await drivers(""), ["Idle", "Mani", "Ravi"]);
  assert.deepEqual(await drivers(`?vehicle=${v3._id}`), ["Mani", "Ravi"]);
  assert.deepEqual(await drivers("?from=2026-01-01&to=2026-01-31"), ["Ravi"]);
  assert.deepEqual(await drivers("?q=mani"), ["Mani"]);
  assert.deepEqual(await drivers("?from=2027-01-01"), []);
  assert.equal((await get("/monitoring/drivers?from=2026-02-02&to=2026-02-01")).status, 400);
});

test("outstanding: pending and approved only, split by the filters, never hidden", async () => {
  const o = (await history(ravi, "?from=2026-03-01&to=2026-03-31")).outstanding;
  assert.deepEqual([o.count, o.amount], [3, 900.3]);
  assert.deepEqual(o.byStatus, [{ status: "PENDING", count: 1, amount: 200.1 }, { status: "APPROVED", count: 2, amount: 700.2 }]);
  assert.deepEqual([o.inFilters, o.outsideFilters], [{ count: 1, amount: 400 }, { count: 2, amount: 500.3 }]);
  assert.deepEqual(o.records.map((r: any) => r._id).sort(), [ids.pending, ids.approved, ids.beta].sort());
  assert.ok(o.records.every((r: any) => r.paidAmount === 0 && r.remainingAmount === r.amount));
});

test("empty history, missing data and unknown ids", async () => {
  const h = await history(idle);
  assert.deepEqual([h.timeline, h.outstanding.records, h.outstanding.amount, h.driver.vehicle], [[], [], 0, null]);
  assert.deepEqual((await history(mani)).timeline.map((e: any) => e.projectName), ["Beta"]);
  assert.equal((await get(`/monitoring/drivers/${oid()}`)).status, 404);
  assert.equal((await get("/monitoring/drivers/abc")).status, 400);
  assert.deepEqual((await get("/monitoring/vehicles?q=tn02")).body.data.map((v: any) => v.vehicleNo), ["TN02BB0002"]);
});

async function exported(url: string) {
  const res = await fetch(`${base}${url}`, { headers: { Authorization: `Bearer ${tok.RSA}` } });
  assert.equal(res.status, 200, url);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await res.arrayBuffer()) as any);
  const [summary, details, campaigns] = wb.worksheets;
  const tableOf = (ws: ExcelJS.Worksheet) => {
    let at = 0;
    ws.eachRow((r, n) => { if (!at && ["Driver ID", "S.No"].includes(String(r.getCell(1).value)) && r.getCell(2).value) at = n; });
    const headers = (ws.getRow(at).values as any[]).slice(1) as string[];
    const rows: Record<string, any>[] = [];
    for (let n = at + 1; ws.getRow(n).getCell(1).value !== null; n++) rows.push(Object.fromEntries(headers.map((h, i) => [h, ws.getRow(n).getCell(i + 1).value])));
    return { rows, ws, at };
  };
  const total = (label: string) => { let v: unknown; summary.eachRow((r) => { if (r.getCell(1).value === label) v = r.getCell(2).value; }); return v; };
  return { name: res.headers.get("content-disposition")!, names: wb.worksheets.map((w) => w.name), summary: tableOf(summary), details: tableOf(details), campaigns: tableOf(campaigns), total };
}

test("export, all drivers: outstanding only, once each, totals match, saved reasons only", async () => {
  await SettlementPayment.updateOne({ _id: ids.pending }, { data: { total: 250, deductTotal: 49.9, expenses: [{ optionLabel: "Toll", description: "NH 44 toll" }], dieselTotal: 100 } });
  const x = await exported("/monitoring/export");
  assert.match(x.name, /Monitoring_Outstanding_All_Drivers_\d{4}-\d{2}-\d{2}\.xlsx/);
  assert.deepEqual(x.names, ["Outstanding Summary", "Outstanding Payment Details", "Campaign Details"]);
  const refs = x.details.rows.map((r) => r["Payment Reference Number"]);
  assert.deepEqual([...refs].sort(), ["T-2", "T-3", "T-5", "T-6"]); // not T-1 (paid) or T-4 (rejected)
  assert.deepEqual([x.total("Total Drivers"), x.total("Total Outstanding Records"), x.total("Total Outstanding Amount"), x.total("Pending Approval Amount"), x.total("Approved Outstanding Amount")], [2, 4, 1899.3, 1199.1, 700.2]);
  const add = (rows: Record<string, any>[], key: string) => Math.round(rows.reduce((s, r) => s + r[key] * 100, 0)) / 100;
  assert.deepEqual([add(x.details.rows, "Outstanding / Remaining Amount"), add(x.summary.rows, "Total Outstanding"), add(x.campaigns.rows, "Total Outstanding Amount")], [1899.3, 1899.3, 1899.3]);
  const toll = x.details.rows.find((r) => r["Payment Reference Number"] === "T-2")!;
  assert.deepEqual([toll["Reason / Payment Purpose"], toll["Gross / Requested Amount"], toll["Paid Amount"], toll["Payment Status"], toll["Project / Campaign Name"], toll["PIF Number"], toll["Vehicle Number"]],
    ["Toll: NH 44 toll", 250, 0, "Pending Approval", "Alpha", "PIF-Alpha", "TN02BB0002"]);
  assert.equal(x.details.rows.find((r) => r["Payment Reference Number"] === "T-3")!["Reason / Payment Purpose"], "Not recorded");
  assert.ok(toll["Campaign Start Date"] instanceof Date && x.details.ws.getCell(x.details.at + 1, 24).numFmt.includes("₹"));
  assert.deepEqual([x.details.ws.views[0].state, !!x.details.ws.autoFilter], ["frozen", true]);
  assert.deepEqual(x.summary.rows.map((r) => [r["Driver Name"], r["Campaign Count"], r["Outstanding Records"]]), [["Mani", 1, 1], ["Ravi", 2, 3]]);
  const alpha = x.campaigns.rows.find((r) => r["Campaign Name"] === "Alpha")!;
  assert.deepEqual([alpha["Vehicle Number(s)"], alpha["Total Outstanding Amount"]], ["TN01AA0001, TN02BB0002", 500.3]);
});

test("export: filters combine, one driver stays one driver, an empty result is a message", async () => {
  const refs = async (url: string) => (await exported(url)).details.rows.map((r) => r["Payment Reference Number"]).sort();
  assert.deepEqual(await refs(`/monitoring/export?from=2026-03-01&to=2026-03-31&vehicle=${v3._id}`), ["T-5", "T-6"]);
  assert.deepEqual(await refs(`/monitoring/export?from=2026-01-20&to=2026-01-20&vehicle=${v2._id}`), ["T-2", "T-3"]);
  assert.deepEqual(await refs("/monitoring/export?q=mani"), ["T-6"]);
  assert.deepEqual(await refs(`/monitoring/drivers/${ravi._id}/export`), ["T-2", "T-3", "T-5"]);
  const one = await exported(`/monitoring/drivers/${ravi._id}/export?from=2026-03-01&vehicle=${v3._id}`);
  assert.match(one.name, /Outstanding_DR-9000_\d{4}/);
  assert.deepEqual([one.details.rows.length, one.total("Selected driver"), one.total("Vehicle Number"), one.total("From Date")], [1, "Ravi (DR-9000)", "TN03CC0003", "01-03-2026"]);
  for (const url of ["/monitoring/export?from=2027-01-01", `/monitoring/drivers/${idle._id}/export`, `/monitoring/export?vehicle=${v1._id}&from=2026-03-01`]) {
    const r = await get(url);
    assert.equal(r.status, 404, url);
    assert.match(r.body.message, /No outstanding payment records/);
  }
  for (const url of ["/monitoring/export", `/monitoring/drivers/${ravi._id}/export`]) {
    assert.equal((await get(url, null)).status, 401);
    assert.equal((await get(url, "RBP")).status, 403);
  }
});
