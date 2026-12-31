/* eslint-disable @typescript-eslint/no-explicit-any */
process.env.MONGO_URI = "mongodb://127.0.0.1:27017/driver_settlement_test_on_road_export";
process.env.JWT_SECRET = "test-secret";
for (const [r, p] of [["RSOP", "p1"], ["RBP", "p2"], ["RSOM", "p3"], ["RSA", "p4"], ["RSO", "p5"]]) {
  process.env[`${r}_USERNAME`] = r;
  process.env[`${r}_PASSWORD`] = p;
}
process.env.STORAGE_TYPE = "local";

import test, { after, before } from "node:test";
import { authFor } from "./workspaceToken.js";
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

const COLUMNS = ["Project Code", "Trackup No", "PIF No", "Client", "To Location", "Vertical", "Vehicle No", "Driver", "Campaign", "Delivered", "Daily Payments"];
let server: Server;
let base = "";
const tok: Record<string, string> = {};
const get = async (role: string, url: string) => fetch(`${base}${url}`, { headers: await authFor(tok[role], url) });
const list = async (query = "") => ((await (await get("RBP", `/settlements/on-road?limit=25${query}`)).json()) as any).data;
async function excel(query = "", role = "RBP") {
  const res = await get(role, `/settlements/on-road/export?${query}`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-disposition")!, /On-Road-Vehicles-\d{4}-\d{2}-\d{2}\.xlsx/);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load((await res.arrayBuffer()) as any);
  const ws = book.worksheets[0];
  const rows: string[][] = [];
  ws.eachRow((row, n) => { if (n > 3) rows.push(COLUMNS.map((_, i) => String(row.getCell(i + 1).value))); });
  return { ws, rows, head: (ws.getRow(3).values as string[]).slice(1), inUse: ws.getCell("B1").value };
}

const id = () => new mongoose.Types.ObjectId();
/** One delivered (or historical) project vehicle row, inserted directly. */
async function row(n: number, o: { vehicle?: any; status?: string; availability?: string; type?: string; location?: string } = {}) {
  const db = mongoose.connection.db!;
  const [project, tv, allotment, driver] = [id(), id(), id(), id()];
  const vehicle = o.vehicle ?? id();
  const pif = `PIF-${String(n).padStart(5, "0")}`;
  const type = o.type ?? "SIGNAGE";
  const historical = o.status === "HISTORICAL";
  const common = { project, trackingVehicle: tv, vehicle, driver, trackupNumber: `JS-${n}`, pifNumber: pif, clientName: `Client ${n}`, vehicleNo: `TN01AB${1000 + n}`, driverName: `Driver ${n}`, driverNumber: `DR-${n}` };
  await db.collection("trackingprojects").insertOne({ _id: project, projectCode: String(10000000 + n), projectType: type, details: {} });
  await db.collection("trackingvehicles").insertOne({ _id: tv, project, pifNumber: pif, trackupNumber: `JS-${n}`, ...(o.location ? { reportingLocation: o.location } : {}) });
  if (!o.vehicle) await db.collection("vehicles").insertOne({ _id: vehicle, vehicleNo: common.vehicleNo, availability: { status: o.availability ?? "IN_USE", project: { pifNumber: pif } } });
  await db.collection("vehicleallotments").insertOne({ _id: allotment, ...common, status: o.status ?? "ACTIVE", activeDriver: historical ? undefined : driver });
  if (historical) await db.collection("budgets").insertOne({ budgetNumber: `BUD-ONROAD-${n}`, vehicle: tv, approvedVersion: 1 });
  else await db.collection("clearances").insertOne({ ...common, allotment, projectType: type, status: "APPROVED", deliveryStatus: "DELIVERED", deliveredAt: new Date(Date.UTC(2026, 0, 1, 0, n)), deliveredBy: "RBP" });
  return vehicle;
}

before(async () => {
  await connectDB();
  assert.match(mongoose.connection.name, /_test_/);
  await mongoose.connection.dropDatabase();
  await seedUsers();
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  for (const [role, password] of [["RSOP", "p1"], ["RBP", "p2"], ["RSOM", "p3"], ["RSA", "p4"], ["RSO", "p5"]]) {
    const r = await fetch(`${base}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role, username: role, password, workspace: "SIGNAGE" }) });
    tok[role] = ((await r.json()) as any).data.token;
  }
});
after(async () => {
  server.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test("empty result: headers only, count 0, same as the screen", async () => {
  const x = await excel();
  assert.deepEqual([x.head, x.rows, x.inUse, (await list()).vehiclesInUse], [COLUMNS, [], 0, 0]);
});

test("all pages, filters, unique IN_USE vehicles, historical excluded, screen = file", async () => {
  let first: any;
  for (let n = 1; n <= 28; n++) { const v = await row(n, { type: n <= 3 ? "ROADSHOW" : "SIGNAGE", location: n === 5 ? "Madurai" : n === 6 ? "Salem" : undefined }); first ??= v; }
  await row(29, { vehicle: first, status: "HISTORICAL" }); // the same vehicle on a second row: counted once
  await row(30, { availability: "AVAILABLE" }); // on road but not IN_USE
  await row(31, { status: "HISTORICAL" }); // historical only: listed, not counted
  const page = await list();
  assert.deepEqual([page.total, page.items.length, page.vehiclesInUse], [31, 31, 28]); // every record on one page, however many
  assert.equal((await list("&page=2&limit=5")).items.length, 31); // paging parameters are ignored

  for (const role of ["RBP", "RSA"]) {
    const x = await excel("", role);
    assert.deepEqual([x.head, x.rows.length, x.inUse], [COLUMNS, 31, 28]);
  }
  const x = await excel("page=2&limit=5"); // paging is ignored by the export
  assert.equal(x.rows.length, 31);
  assert.equal(x.ws.getCell("A1").value, "Total Vehicles In Use");
  assert.equal(x.ws.autoFilter && true, true);
  assert.deepEqual(x.ws.views.map((v: any) => [v.state, v.ySplit]), [["frozen", 3]]);
  const five = x.rows.find((r) => r[2] === "PIF-00005")!;
  assert.deepEqual(five.slice(0, 8), ["10000005", "JS-5", "PIF-00005", "Client 5", "Madurai", "Signage", "TN01AB1005", "Driver 5 · DR-5"]);
  assert.ok(x.rows.some((r) => r[2] === "PIF-00031 (Historical)"));
  // each vehicle shows its own location; one without a saved location (older / historical) shows none, never another vehicle's
  assert.equal(x.rows.find((r) => r[2] === "PIF-00006")![4], "Salem");
  assert.equal(x.rows.find((r) => r[2] === "PIF-00031 (Historical)")![4], "—");
  assert.deepEqual((await list("&q=Madurai")).items.map((i: any) => [i.pifNumber, i.toLocation]), [["PIF-00005", "Madurai"]]);

  for (const [query, count, inUse] of [["projectType=ROADSHOW", 3, 3], ["q=PIF-00030", 1, 0], ["q=PIF-00031", 1, 0], ["q=nothing", 0, 0]] as const) {
    const f = await excel(query);
    const ui = await list(`&${query}`);
    assert.deepEqual([f.rows.length, f.inUse, ui.total, ui.vehiclesInUse], [count, inUse, count, inUse], query);
  }
});

test("only RBP and RSA may export", async () => {
  for (const role of ["RSOM", "RSO", "RSOP"]) assert.equal((await get(role, "/settlements/on-road/export")).status, 403, role);
  assert.equal((await fetch(`${base}/settlements/on-road/export`)).status, 401);
});

test("combined filters + search, and final-settled vehicles are hidden but still counted", async () => {
  const before = await list();
  const db = mongoose.connection.db!;
  const tvOf = async (pif: string) => (await db.collection("trackingvehicles").findOne({ pifNumber: pif }))!;
  const clr: any = await db.collection("clearances").findOne({ pifNumber: "PIF-00010" });
  const roadshow: any = await db.collection("clearances").findOne({ pifNumber: "PIF-00002" });
  await db.collection("trackingprojects").updateOne({ _id: roadshow.project }, { $set: { "details.startDate": "2026-03-01", "details.endDate": "2026-03-10" } });
  await db.collection("trackingprojects").updateOne({ _id: clr.project }, { $set: { "details.fromDate": "2026-05-01", "details.toDate": "2026-05-10" } });
  // both campaigns are over: hidden from the list and the file, counted, and shown on request
  const running = await list();
  assert.ok(!running.items.some((i: any) => ["PIF-00002", "PIF-00010"].includes(i.pifNumber)));
  assert.deepEqual([running.campaignEnded, running.total, running.vehiclesInUse], [2, before.total - 2, before.vehiclesInUse]);
  assert.equal((await excel()).rows.length, before.total - 2);
  // extended beyond today through the allotment: running again
  await db.collection("vehicleallotments").updateOne({ _id: roadshow.allotment }, { $set: { projectEnd: "2999-01-01" } });
  assert.equal((await list()).campaignEnded, 1);
  await db.collection("vehicleallotments").updateOne({ _id: roadshow.allotment }, { $unset: { projectEnd: 1 } });
  const pifs = async (q: string) => (await list(`&ended=true&${q}`)).items.map((i: any) => i.pifNumber).sort();
  assert.deepEqual(await pifs("driver=Driver%202&projectType=ROADSHOW"), ["PIF-00002"]);
  assert.deepEqual(await pifs("vehicleNo=1010"), ["PIF-00010"]);
  assert.deepEqual(await pifs("project=10000010"), ["PIF-00010"]);
  assert.deepEqual(await pifs("from=2026-03-05&to=2026-03-06"), ["PIF-00002"]);
  assert.deepEqual(await pifs("from=2026-05-11"), []);
  assert.deepEqual(await pifs("location=Madurai&q=PIF-00005"), ["PIF-00005"]);
  assert.deepEqual(await pifs("location=Madurai&q=PIF-00006"), []); // filters and search both apply

  // a final settlement for the current driver hides the vehicle from the table, nothing is deleted, and the in-use count is unchanged
  const tv = await tvOf("PIF-00010");
  await db.collection("settlementpayments").insertOne({ category: "FINAL", status: "PENDING", trackingVehicle: tv._id, driver: clr.driver, paymentNumber: "DSE-HIDE-1", idempotencyKey: "hide-1", submittedAt: new Date() });
  const after = await list();
  assert.deepEqual([after.total, after.finalSettled, after.vehiclesInUse], [before.total - 2, 1, before.vehiclesInUse]); // PIF-00002's campaign is still over
  assert.ok(!after.items.some((i: any) => i.pifNumber === "PIF-00010"));
  assert.equal(await db.collection("clearances").countDocuments({ pifNumber: "PIF-00010" }), 1);
  // a final of another (replaced) driver on the same vehicle does not hide it
  await db.collection("settlementpayments").insertOne({ category: "FINAL", status: "PENDING", trackingVehicle: (await tvOf("PIF-00011"))._id, driver: id(), paymentNumber: "DSE-HIDE-2", idempotencyKey: "hide-2", submittedAt: new Date() });
  assert.ok((await list()).items.some((i: any) => i.pifNumber === "PIF-00011"));
  // the export agrees with the screen
  assert.equal((await excel()).rows.length, after.total);
});
