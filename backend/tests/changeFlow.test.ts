/* eslint-disable @typescript-eslint/no-explicit-any */
/** One mock project driven through the real API by every role: budget, allotment, clearance, delivery, driver change, payments, edits, reports. */
process.env.MONGO_URI = "mongodb://127.0.0.1:27017/driver_settlement_test_change_flow";
process.env.JWT_SECRET = "test-secret";
const PW: Record<string, string> = { RSOP: "p1", RBP: "p2", RSOM: "p3", RSA: "p4", RSO: "p5" };
for (const [r, p] of Object.entries(PW)) {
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

(await import("../src/config/dataEntry.js")).dataEntry.enabled = false; // PRODUCTION MODE date rules
const { config: cfg } = await import("../src/config/index.js");
cfg.mongoUri = process.env.MONGO_URI!;
cfg.env = "test";
const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), "ds-change-flow-"));
cfg.storage.localDir = storageDir;
const { default: app } = await import("../src/app.js");
const { connectDB } = await import("../src/db/connect.js");
const { seedUsers } = await import("../src/services/auth.service.js");
const { addDays, todayYmd } = await import("../src/validators/vehicle.validator.js");

const d = (n: number) => addDays(todayYmd(), n);
let server: Server;
let base = "";
const tok: Record<string, string> = {};
const api = async (role: string, method: string, url: string, body?: unknown) => {
  const res = await fetch(base + url, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok[role]}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = (res.headers.get("content-type") ?? "").includes("json");
  return { status: res.status, body: json ? ((await res.json()) as any) : null };
};
const ok = async (role: string, method: string, url: string, body?: unknown, status = 200) => {
  const r = await api(role, method, url, body);
  assert.equal(r.status, status, `${role} ${method} ${url}: ${JSON.stringify(r.body)}`);
  return r.body?.data;
};
const no = async (status: number, message: RegExp, role: string, method: string, url: string, body?: unknown) => {
  const r = await api(role, method, url, body);
  assert.equal(r.status, status, `${role} ${method} ${url}: ${JSON.stringify(r.body)}`);
  assert.match(r.body.message, message);
};
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2048, 7)]);
const PDF = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(500, 32)]);
const upload = async (role: string, url: string, buf: Buffer, name: string, type: string) => {
  const fd = new FormData();
  fd.append("file", new Blob([new Uint8Array(buf)], { type }), name);
  const res = await fetch(base + url, { method: "POST", headers: { Authorization: `Bearer ${tok[role]}` }, body: fd });
  return { status: res.status, body: (await res.json()) as any };
};
let n = 0;
const key = () => `flow-key-${++n}`;

before(async () => {
  await connectDB();
  assert.match(mongoose.connection.name, /_test_/);
  await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
  await seedUsers();
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  for (const role of Object.keys(PW)) {
    const r = await fetch(`${base}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role, username: role, password: PW[role], workspace: "ROADSHOW" }) });
    tok[role] = ((await r.json()) as any).data.token;
    assert.ok(tok[role], role);
  }
});
after(async () => {
  server.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  fs.rmSync(storageDir, { recursive: true, force: true });
});

const mkVehicle = () => ok("RBP", "POST", "/vehicles", {
  vehicleNo: `TN30CF${4000 + ++n}`, make: "Tata", model: "Ace", type: "Centre Portion Without Roof", yearOfManufacture: 2022, purchaseDate: "2022-06-15", currentRunning: 1, totalRunning: 2,
  fc: [], insurance: [], rtoPermission: [], policePermission: [], permit: [], availability: { status: "AVAILABLE" },
}, 201);
const mkDriver = (driverName: string) => ok("RBP", "POST", "/drivers", {
  driverName, driverType: "COMPANY_DRIVER", mobileNumber: String(9400000000 + ++n), salary: 400, accountName: driverName, accountNumber: "123456789012", ifscCode: "SBIN0001234", bankName: "SBI", availability: { status: "AVAILABLE" },
}, 201);

let tv: any, tv2: any, allotment: string, cid: string;
let first: any, second: any, v1: any, v2: any;

test("8. Extra KM is Yes / No on the request; every budget field except Toll, Others and Comment is mandatory", async () => {
  const p = await ok("RSOP", "POST", "/tracking", { projectType: "ROADSHOW", details: {
    projectCode: "15000009", billingName: "Flow Roadshow", stateCode: "33", startDate: d(-4), endDate: d(8), reportingDate: d(-4), sundayHalt: "NO", kmAllotted: "90 KM per day", extraKmAllowed: "YES",
    numberOfVans: 2, vehicleTypes: [{ code: "CENTRE_NO_ROOF", quantity: 2 }], reportingLocations: ["Chennai", "Trichy"], vehicleLocations: ["Chennai", "Trichy"],
  } }, 201);
  [tv, tv2] = p.vehicles;
  const budget = { onRoadDate: d(-4), completionDate: d(8), numberOfDays: 13, mileage: 10, estimatedKmPerDay: 90, fuelRate: 95, salaryAmount: 500, foodAmount: 250, totalKm: 0, fromLocation: "Chennai", toLocation: "Madurai" };
  for (const k of ["mileage", "estimatedKmPerDay", "fuelRate", "salaryAmount", "foodAmount", "totalKm", "fromLocation"]) // To is the vehicle's own reporting location, set by the server
    await no(400, /is required/, "RBP", "POST", "/budgets", { vehicleId: tv._id, ...budget, [k]: "" });
  for (const x of [tv, tv2]) {
    const b = await ok("RBP", "POST", "/budgets", { vehicleId: x._id, ...budget }, 201);
    const bid = b._id ?? b.budget?._id;
    await no(400, /Mileage is required/, "RBP", "PUT", `/budgets/${bid}`, { ...budget, mileage: "" });
    await ok("RBP", "POST", `/budgets/${bid}/submit`, {});
    await ok("RSOM", "POST", `/approvals/${bid}/approve`, { version: b.currentVersion ?? b.version ?? 1 });
  }
});

test("1. RBP edits the onboarded vehicle and driver, but not the bank details (RSA does)", async () => {
  [v1, v2] = [await mkVehicle(), await mkVehicle()];
  [first, second] = [await mkDriver("First Driver"), await mkDriver("Second Driver")];
  const { _id, ...rest } = await ok("RBP", "GET", `/vehicles/${v1._id}`);
  assert.equal((await ok("RBP", "PUT", `/vehicles/${_id}`, { ...rest, model: "Ace Gold" })).model, "Ace Gold");
  assert.equal((await ok("RBP", "PUT", `/drivers/${first._id}`, { driverName: "First Edited" })).driverName, "First Edited");
  await no(403, /Only RSA/, "RBP", "PUT", `/drivers/${first._id}`, { accountNumber: "999988887777" });
  assert.equal((await ok("RSA", "PUT", `/drivers/${first._id}`, { bankName: "HDFC Bank" })).bankName, "HDFC Bank");
});

test("2. the allotted vehicle and driver change freely until RSA approves, then they are locked until delivery", async () => {
  const sched = { expectedReleaseDate: d(9), expectedReleaseTime: "20:00", nextAvailableDate: d(10), nextAvailableTime: "09:00" };
  allotment = (await ok("RBP", "POST", "/vehicle-allotments", { vehicleId: v1._id, pifNumber: tv.pifNumber, ...sched, driverId: second._id }, 201))._id;
  await ok("RBP", "POST", `/vehicle-allotments/${allotment}/change-vehicle`, { vehicleId: v2._id, reason: "Better van" });
  allotment = (await ok("RBP", "GET", "/vehicle-allotments?limit=50")).items.find((x: any) => x.pifNumber === tv.pifNumber && x.status === "ACTIVE")._id; // a changed vehicle is a new allotment
  await ok("RBP", "POST", `/vehicle-allotments/${allotment}/change-driver`, { driverId: first._id, reason: "Better driver" });
  const row = (await ok("RSA", "GET", "/rsa-clearances?limit=50")).items.find((x: any) => x.pifNumber === tv.pifNumber);
  cid = row._id;
  const finals = (await ok("RBP", "GET", "/settlements/projects?limit=50&kind=final")).items.filter((x: any) => x.trackingVehicle === tv._id).map((x: any) => x.driverName);
  assert.deepEqual(finals, ["First Edited"], "a driver changed before the vehicle ever went On Road never worked: no final settlement");
  assert.equal((await ok("RBP", "GET", `/settlements/projects/${tv._id}`)).campaign.fromDate, d(-4), "the driver who starts has the whole campaign");
  assert.deepEqual([row.status, row.vehicleNo, row.driverName], ["YET_TO_APPROVE", v2.vehicleNo, "First Edited"], "RSA sees the changed vehicle and driver");
  await ok("RSA", "POST", `/rsa-clearances/${cid}/approve`, {});
  await no(409, /RSA has approved/, "RBP", "POST", `/vehicle-allotments/${allotment}/change-vehicle`, { vehicleId: v1._id, reason: "Too late" });
  await no(409, /RSA has approved/, "RBP", "POST", `/vehicle-allotments/${allotment}/change-driver`, { driverId: second._id, reason: "Too late" });
  assert.equal((await ok("RBP", "GET", `/vehicle-allotments/${allotment}`)).locked, true);
  const s = await upload("RBP", `/on-road-vehicles/${cid}/photos/speedometer`, JPG, "s.jpg", "image/jpeg");
  const e = await upload("RBP", `/on-road-vehicles/${cid}/photos/evidence`, JPG, "e.jpg", "image/jpeg");
  await ok("RBP", "POST", `/on-road-vehicles/${cid}/deliver`, { description: "Vehicle handed over to the assigned driver for the campaign.", speedometerPhoto: { key: s.body.data.key }, evidencePhoto: { key: e.body.data.key } }, 201);
  assert.equal((await ok("RBP", "GET", `/vehicle-allotments/${allotment}`)).locked, false);
});

const day = d(-3);
const daily = (over: object) => ({ paymentFor: "ROADSHOW", fromDate: day, toDate: day, idempotencyKey: key(), ...over });
const url = () => `/settlements/projects/${tv._id}/daily`;
let bill: any;
const ids: string[] = [];

test("5. bulk payments: reason + bill for everything except Food, small images / PDF only, several lines for one vehicle and day", async () => {
  for (const role of ["RBP", "RSA"]) {
    const up = await upload(role, "/settlements/attachments", role === "RBP" ? PDF : JPG, role === "RBP" ? "bill.pdf" : "bill.jpg", role === "RBP" ? "application/pdf" : "image/jpeg");
    assert.equal(up.status, 201, JSON.stringify(up.body));
    bill = up.body.data;
  }
  assert.equal((await upload("RBP", "/settlements/attachments", Buffer.concat([JPG, Buffer.alloc(2 * 1024 * 1024)]), "big.jpg", "image/jpeg")).status, 413);
  assert.equal((await upload("RBP", "/settlements/attachments", Buffer.from("hello"), "note.txt", "text/plain")).status, 400);
  assert.equal((await upload("RSOM", "/settlements/attachments", JPG, "a.jpg", "image/jpeg")).status, 403);

  const toll = { bulk: true, expenses: [{ optionKey: "TOLL", amount: "120" }] };
  await no(400, /Reason is required/, "RBP", "POST", url(), daily({ ...toll, attachments: [bill] }));
  await no(400, /attachment .* is required/, "RSA", "POST", url(), daily({ ...toll, remark: "Highway toll" }));
  await no(400, /payment bills/, "RBP", "POST", url(), daily({ ...toll, remark: "Highway toll", attachments: [{ ...bill, key: bill.key.replace("payment-proofs", "vehicle-documents") }] }));
  const lines: [string, object][] = [
    ["RBP", { bulk: true, foodAmount: "250" }],
    ["RBP", { ...toll, remark: "Highway toll", attachments: [bill] }],
    ["RSA", { bulk: true, dieselEntries: [{ amount: "1500" }], remark: "Diesel fill", attachments: [bill] }],
    ["RSA", { ...toll, remark: "Second toll", attachments: [bill] }],
  ];
  for (const [role, body] of lines) ids.push((await ok(role, "POST", url(), daily(body), 201))._id);
  assert.equal(new Set(ids).size, 4);
  for (const role of ["RBP", "RSA", "RSOM"]) {
    const p = await ok(role, "GET", `/settlements/${ids[1]}`);
    assert.deepEqual([p.data.remark, p.data.attachments.length, p.fromDate], ["Highway toll", 1, day], role);
    assert.match(p.data.attachments[0].url, /payment-proofs/);
  }
});

test("7. daily: RBP and RSA edit until RSOM approves, reason mandatory, versions kept, nothing after approval", async () => {
  const id = ids[1];
  const edit = (over: object) => ({ paymentFor: "ROADSHOW", fromDate: day, toDate: day, expenses: [{ optionKey: "TOLL", amount: "150" }], version: 1, reason: "Wrong toll amount", ...over });
  await no(400, /reason/i, "RBP", "POST", `/settlements/${id}/edit`, edit({ reason: "" }));
  await no(400, /attachment/, "RBP", "POST", `/settlements/${id}/edit`, edit({ attachments: [] }));
  await ok("RBP", "GET", `/settlements/${id}/edit-context`);
  const one = await ok("RBP", "POST", `/settlements/${id}/edit`, edit({}));
  assert.deepEqual([one.version, one.status, one.amount, one.data.remark, one.data.attachments.length], [2, "PENDING", 150, "Highway toll", 1]);
  await no(409, /changed; refresh/, "RSA", "POST", `/settlements/${id}/edit`, edit({}));
  const two = await ok("RSA", "POST", `/settlements/${id}/edit`, edit({ version: 2, expenses: [{ optionKey: "TOLL", amount: "160" }], reason: "Bill says 160" }));
  assert.deepEqual(two.versions.map((v: any) => [v.version, v.role, v.amount, v.reason]), [[1, "RBP", 120, two.versions[0].reason], [2, "RBP", 150, "Wrong toll amount"], [3, "RSA", 160, "Bill says 160"]]);
  await no(409, /changed|version|refresh/i, "RSOM", "POST", `/settlements/${id}/approve`, { version: 1 });
  await ok("RSOM", "POST", `/settlements/${id}/approve`, { version: 3 });
  for (const role of ["RBP", "RSA"]) await no(409, /already approved/, role, "POST", `/settlements/${id}/edit`, edit({ version: 3 }));
});

test("6. status filters: Pending Approval, Pending Payments, Pending Reference Entry", async () => {
  const list = async (role: string, status: string) => (await ok(role, "GET", `/settlements?scope=all&category=DAILY&status=${status}&limit=100`)).items.map((x: any) => x._id).sort();
  for (const role of ["RBP", "RSA"]) {
    assert.deepEqual(await list(role, "PENDING"), [ids[0], ids[2], ids[3]].sort(), role);
    assert.deepEqual(await list(role, "APPROVED"), [ids[1]], role);
    assert.deepEqual(await list(role, "REFERENCE_PENDING"), [], role);
  }
  // paid without a reference, as older / imported records are
  await mongoose.connection.collection("settlementpayments").updateOne({ _id: new mongoose.Types.ObjectId(ids[1]) }, { $set: { status: "COMPLETED", completion: { paymentMode: "CASH", paymentDate: d(0), referenceNumber: "" } } });
  for (const role of ["RBP", "RSA"]) assert.deepEqual(await list(role, "REFERENCE_PENDING"), [ids[1]], role);
  await ok("RSA", "POST", `/settlements/${ids[1]}/reference`, { reference: "UTR12345" });
  for (const role of ["RBP", "RSA"]) assert.deepEqual(await list(role, "REFERENCE_PENDING"), [], role);
});

test("3. On Road lists running campaigns only; an ended one is hidden for RBP and RSA", async () => {
  const pifs = async (role: string, q = "") => (await ok(role, "GET", `/settlements/on-road?limit=50${q}`)).items.map((x: any) => x.pifNumber);
  const projects = mongoose.connection.collection("trackingprojects"), allots = mongoose.connection.collection("vehicleallotments");
  const project: any = await projects.findOne({ projectCode: "15000009" });
  const a: any = await allots.findOne({ _id: new mongoose.Types.ObjectId(allotment) });
  for (const role of ["RBP", "RSA"]) assert.deepEqual(await pifs(role), [tv.pifNumber], role);
  await projects.updateOne({ _id: project._id }, { $set: { "details.endDate": d(-1) } });
  await allots.updateOne({ _id: a._id }, { $set: { projectEnd: d(-1) } });
  for (const role of ["RBP", "RSA"]) assert.deepEqual([await pifs(role), await pifs(role, "&ended=true")], [[], [tv.pifNumber]], role);
  await projects.updateOne({ _id: project._id }, { $set: { "details.endDate": project.details.endDate } });
  await allots.updateOne({ _id: a._id }, a.projectEnd === undefined ? { $unset: { projectEnd: 1 } } : { $set: { projectEnd: a.projectEnd } });
  assert.deepEqual(await pifs("RBP"), [tv.pifNumber]);
});

test("4. after delivery the driver is changed with a reason: the old one takes no daily payment and is offered for final settlement", async () => {
  await ok("RBP", "POST", `/vehicle-allotments/${allotment}/change-driver`, { driverId: second._id, reason: "Driver fell sick" });
  const picker = async (role: string, q = "") => (await ok(role, "GET", `/settlements/projects?limit=50${q}`)).items.filter((x: any) => x.trackingVehicle === tv._id).map((x: any) => x.driverName).sort();
  for (const role of ["RBP", "RSA"]) {
    assert.ok(!(await picker(role)).includes("First Edited"), `${role}: not offered for a daily payment`);
    assert.ok((await picker(role, "&kind=final")).includes("First Edited"), `${role}: offered for the final settlement`);
    await no(409, /no more daily payments/, role, "POST", url(), daily({ foodAmount: "100", driverId: first._id }));
  }
});

test("7 + 8. final: typed Excess KM is a record only; RBP and RSA edit until RSO approves", async () => {
  // everything of the old driver is decided, paid and referenced first
  for (const id of [ids[0], ids[2], ids[3]]) {
    await ok("RSOM", "POST", `/settlements/${id}/approve`, { version: 1 });
    await ok("RSA", "POST", `/settlements/${id}/complete`, { referenceNumber: `UTR-${id.slice(-6)}`, paymentDate: d(0), paymentMode: "EPAYMENT", bankName: "SBI" });
  }
  const q = `?driver=${first._id}`;
  const pre = (await ok("RBP", "GET", `/settlements/projects/${tv._id}${q}`)).prefill;
  const form = (over: object) => ({
    driverId: first._id, fixedMileage: "10", openingKm: "1000", closingKm: "1300", dieselCost: "95", ioclLitres: "30", perDaySalary: "500", perDayFood: "250", onRoadDays: "2", onRoadSundays: "0",
    suspenseAmount: String(pre.suspenseAmount ?? 0), expenses: [], deductions: { previousSalary: String(pre.driverChangeAmount ?? 0) }, driverChangeAmount: pre.driverChangeAmount, ...over,
  });
  const f = await ok("RBP", "POST", `/settlements/projects/${tv._id}/final`, form({ excessKm: "45.5", idempotencyKey: key() }), 201);
  assert.equal(f.driverName, "First Edited");
  assert.deepEqual([f.data.km.excessKm, f.data.km.excessKmTyped], [45.5, true]);
  const edit = (role: string, version: number, over: object) => [role, "POST", `/settlements/${f._id}/edit`, form({ excessKm: "45.5", version, reason: "Excess KM corrected", ...over })] as const;
  await no(400, /reason/i, ...edit("RBP", 1, { excessKm: "60", reason: "" }));
  const e1 = await ok(...edit("RBP", 1, { excessKm: "60" }));
  assert.deepEqual([e1.version, e1.data.km.excessKm, e1.amount], [2, 60, f.amount], "the KM changes, the amount does not");
  const e2 = await ok(...edit("RSA", 2, { excessKm: "60", onRoadDays: "3", reason: "One more day" }));
  assert.deepEqual([e2.version, e2.amount], [3, f.amount + 750]);
  assert.deepEqual((await ok("RSO", "GET", `/settlements/${f._id}`)).versions.map((v: any) => v.role), ["RBP", "RBP", "RSA"]);
  await ok("RSO", "POST", `/settlements/${f._id}/approve`, { version: 3 });
  for (const role of ["RBP", "RSA"]) await no(409, /already approved/, ...edit(role, 3, { excessKm: "1" }));
});

test("9. RBP has the reports and monitoring; bank details stay read-only there", async () => {
  for (const kind of ["approved-payments", "driver-salary", "vehicle-mis", "driver-list"]) {
    const [rso, rbp] = [await api("RSO", "GET", `/settlements/reports/${kind}`), await api("RBP", "GET", `/settlements/reports/${kind}`)];
    assert.deepEqual([rbp.status, rbp.body], [200, rso.body], kind);
    assert.equal((await api("RBP", "GET", `/settlements/reports/${kind}/export`)).status, 200, kind);
  }
  const mon = await ok("RBP", "GET", "/monitoring/drivers");
  assert.ok(JSON.stringify(mon).includes("First Edited"));
  assert.equal((await api("RBP", "PUT", `/monitoring/drivers/${first._id}/bank`, { bankName: "X" })).status, 403);
});
