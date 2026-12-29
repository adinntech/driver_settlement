/* eslint-disable @typescript-eslint/no-explicit-any */
process.env.MONGO_URI = "mongodb://127.0.0.1:27017/driver_settlement_test_historical_allotment";
process.env.JWT_SECRET = "test-secret";
process.env.RSOP_USERNAME = "RSOP";
process.env.RSOP_PASSWORD = "pass2";
process.env.RBP_USERNAME = "RBP";
process.env.RBP_PASSWORD = "123123";
process.env.RSOM_USERNAME = "RSOM";
process.env.RSOM_PASSWORD = "pass3";
process.env.STORAGE_TYPE = "local";
process.env.RSA_USERNAME = "RSA";
process.env.RSA_PASSWORD = "pass4";

import { perVehicleTrackups } from "./legacyNumbers.js";
import test from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import mongoose from "mongoose";
import "./dataEntryUser.js"; // fills the business dates a form requires
import { addReferences } from "./addReferences.js";

const { dataEntry } = await import("../src/config/dataEntry.js");
dataEntry.enabled = true; // DATA ENTRY MODE ON (individual tests switch it off)

// SAFETY: modules are imported dynamically after the config points at the throw-away test database.
const { config: cfg } = await import("../src/config/index.js");
cfg.mongoUri = "mongodb://127.0.0.1:27017/driver_settlement_test_historical_allotment";
cfg.storage.type = "local";
const { default: app } = await import("../src/app.js");
const { connectDB } = await import("../src/db/connect.js");
const { seedUsers } = await import("../src/services/auth.service.js");
const { User } = await import("../src/models/User.js");
const { Vehicle, VehicleHistory } = await import("../src/models/Vehicle.js");
const { Driver, DriverHistory } = await import("../src/models/Driver.js");
const { TrackingProject } = await import("../src/models/TrackingProject.js");
const { TrackingVehicle } = await import("../src/models/TrackingVehicle.js");
const { Budget } = await import("../src/models/Budget.js");
const { VehicleAllotment, AllotmentEvent } = await import("../src/models/VehicleAllotment.js");
const { pendingDriverChange } = await import("../src/services/driverChangeDeduction.js");
const { addDays, todayYmd } = await import("../src/validators/vehicle.validator.js");
const { runAvailabilityJob, runDriverAvailabilityJob } = await import("../src/jobs/availabilityScheduler.js");

const today = todayYmd();
const d = (n: number) => addDays(today, n);
const at = (ymd: string, hhmm = "10:00") => new Date(`${ymd}T${hhmm}:00+05:30`);

let server: Server;
let base = "";
{
  await connectDB();
  assert.match(mongoose.connection.name, /_test_/, "refusing to drop a non-test database");
  await mongoose.connection.dropDatabase();
  await Promise.all([User.init(), Vehicle.init(), VehicleHistory.init(), Driver.init(), DriverHistory.init(), TrackingProject.init(), TrackingVehicle.init(), Budget.init(), VehicleAllotment.init(), AllotmentEvent.init()]);
  await seedUsers();
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
}
const call = async (path: string, method = "GET", body?: unknown, token?: string) => {
  const res = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as { success: boolean; message: string; data: any } };
};
const login = async (role: string, u: string, p: string) => (await call("/auth/login", "POST", { role, username: u, password: p, workspace: "SIGNAGE" })).body.data.token as string;
let tk: { rbp: string; rsop: string; rsom: string } | undefined;
const T = async () => (tk ??= { rbp: await login("RBP", "RBP", "123123"), rsop: await login("RSOP", "RSOP", "pass2"), rsom: await login("RSOM", "RSOM", "pass3") });
const rbp = async () => (await T()).rbp;

// ---- fixtures
let seq = 0;
const mkVehicle = async () => {
  const r = await call("/vehicles", "POST", {
    vehicleNo: `TN${20 + (seq % 70)}ZD${2000 + seq++}`, make: "Tata", model: "Ace", type: "Centre Portion Without Roof", yearOfManufacture: 2022, purchaseDate: "2022-06-15", currentRunning: 1, totalRunning: 2,
    fc: [], insurance: [], rtoPermission: [], policePermission: [], permit: [], availability: { status: "AVAILABLE" },
  }, await rbp());
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.data as any;
};
let phone = 8000000000;
let dseq = 0;
const NAMES = ["Arun", "Balu", "Chandru", "Dinesh", "Elango", "Fazil", "Gopi", "Hari", "Imran", "Jeeva", "Karthi", "Lokesh", "Manoj", "Naveen", "Om", "Prakash", "Qadir", "Ravi", "Siva", "Tamil", "Uday", "Vijay", "Wasim", "Xavier", "Yogi", "Zakir"];
const mkDriver = async (availability: unknown = { status: "AVAILABLE" }, over: Record<string, unknown> = {}) => {
  const r = await call("/drivers", "POST", { driverName: `${NAMES[dseq % 26]} ${NAMES[(dseq++ * 7 + 3) % 26]}`.replace(/\d/g, ""), driverType: dseq % 2 ? "COMPANY_DRIVER" : "ACTING_DRIVER", mobileNumber: String(phone++), availability, ...over }, await rbp());
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.data as any;
};
const budgetNo = (() => { let n = 0; return () => `BUD-HA-${++n}`; })();
// several approved projects: the pool of project vehicles (trackup numbers) the tests draw from
const pool: any[] = [];
const projects: any[] = [];
for (let k = 0; k < 4; k++) {
  const t = await T();
  const r = await call("/tracking", "POST", { projectType: "SIGNAGE", details: { projectCode: "12000001", client: "Delta Foods", location: "Salem", date: d(0), fromDate: d(0), toDate: d(20), numberOfVehicles: 20, vehicleTypes: [{ code: "CENTRE_NO_ROOF", quantity: 20 }] } }, t.rsop);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const proj = await perVehicleTrackups<any>(r.body.data);
  projects.push(proj);
  pool.push(...proj.vehicles);
  for (const tv of proj.vehicles) await Budget.create({ budgetNumber: budgetNo(), vehicle: tv._id, project: proj._id, data: {}, total: 1000, currentVersion: 1, approvalStatus: "APPROVED", approvedVersion: 1, createdBy: "RBP", updatedBy: "RBP" });
}
const proj = { vehicles: pool };
let pn = 0;
const sched = (over: Record<string, unknown> = {}) => ({ expectedReleaseDate: d(3), expectedReleaseTime: "20:00", nextAvailableDate: d(4), nextAvailableTime: "09:00", ...over });
const allot = async (vehicleId: string, driverId?: string | null, over: Record<string, unknown> = {}) =>
  call("/vehicle-allotments", "POST", { vehicleId, pifNumber: proj.vehicles[pn++].pifNumber, ...sched(), ...(driverId === undefined ? {} : { driverId }), ...over }, await rbp());
const drv = async (id: string) => (await Driver.findById(id).lean()) as any;
const veh = async (id: string) => (await Vehicle.findById(id).lean()) as any;
const alt = async (id: string) => (await VehicleAllotment.findById(id).lean()) as any;
const events = async (id: string) => (await AllotmentEvent.find({ allotment: id }).sort({ createdAt: 1, _id: 1 }).lean()) as any[];


const LIVE_AT = { allottedDate: d(0), allottedTime: "09:00" };
const PAST = { allottedDate: "2024-03-10", allottedTime: "09:00" };
const inUse = async (vehicleId: string, driverId: string | null, over: Record<string, unknown> = {}) => {
  const r = await allot(vehicleId, driverId, { ...LIVE_AT, ...over });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.data as any;
};

test("ON: a historical entry accepts a vehicle and a driver live on another project, and leaves them untouched", async () => {
  const v = await mkVehicle();
  const dr = await mkDriver();
  const live = await inUse(v._id, dr._id);
  const vBefore = await veh(v._id);
  const dBefore = await drv(dr._id);
  const vh = (await VehicleHistory.countDocuments({ vehicle: v._id })) as number;
  const dh = (await DriverHistory.countDocuments({ driver: dr._id })) as number;

  const r = await allot(v._id, dr._id, PAST);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const h = await alt(r.body.data._id);
  assert.equal(h.status, "HISTORICAL");
  assert.equal(h.activeDriver, undefined);
  assert.equal(String(h.driver), dr._id);
  assert.equal(h.allottedAt.toISOString(), at("2024-03-10", "09:00").toISOString()); // the typed business date is kept
  assert.notEqual(h.pifNumber, live.pifNumber);
  assert.equal((await events(h._id))[0].details.historical, true);

  // the live assignment is exactly as before
  assert.deepEqual(await veh(v._id), vBefore);
  assert.deepEqual(await drv(dr._id), dBefore);
  assert.equal(await VehicleHistory.countDocuments({ vehicle: v._id }), vh);
  assert.equal(await DriverHistory.countDocuments({ driver: dr._id }), dh);
  const still = await alt(live._id);
  assert.equal(still.status, "ACTIVE");
  assert.equal(String(still.activeDriver), dr._id);
});

test("ON: live availability and pickers stay accurate; the historical row is never ACTIVE", async () => {
  const v = await mkVehicle();
  const dr = await mkDriver();
  const r = await allot(v._id, dr._id, PAST); // both free -> a normal live allotment (existing behaviour)
  assert.equal(r.status, 201);
  assert.equal((await alt(r.body.data._id)).status, "ACTIVE");
  const second = await allot(v._id, dr._id, PAST); // now both busy -> historical
  assert.equal(second.status, 201);
  assert.equal((await alt(second.body.data._id)).status, "HISTORICAL");
  assert.equal((await veh(v._id)).availability.status, "IN_USE");
  assert.equal((await drv(dr._id)).availability.status, "IN_USE");
  assert.equal(await VehicleAllotment.countDocuments({ vehicle: v._id, status: "ACTIVE" }), 1);
  assert.equal(await VehicleAllotment.countDocuments({ activeDriver: dr._id }), 1);
  // the projects list marks it historical
  const list = await call(`/vehicle-allotments?status=HISTORICAL&vehicleNo=${v.vehicleNo}`, "GET", undefined, await rbp());
  assert.equal(list.body.data.items.length, 1);
});

test("ON: a vehicle only (driver free) and a driver only (vehicle free) busy are each historical", async () => {
  const v = await mkVehicle();
  const free = await mkDriver();
  await inUse(v._id, null);
  const r1 = await allot(v._id, free._id, PAST);
  assert.equal(r1.status, 201, JSON.stringify(r1.body));
  assert.equal((await alt(r1.body.data._id)).status, "HISTORICAL");
  assert.equal((await drv(free._id)).availability.status, "AVAILABLE"); // the free driver was not reserved

  const v2 = await mkVehicle();
  const d2 = await mkDriver();
  await inUse(await (await mkVehicle())._id, d2._id);
  const r2 = await allot(v2._id, d2._id, PAST);
  assert.equal(r2.status, 201, JSON.stringify(r2.body));
  assert.equal((await alt(r2.body.data._id)).status, "HISTORICAL");
  assert.equal((await veh(v2._id)).availability.status, "AVAILABLE"); // the free vehicle was not reserved
});

test("ON: not-available drivers are accepted; inactive vehicles still are not", async () => {
  const v = await mkVehicle();
  const na = await mkDriver({ status: "NOT_AVAILABLE", notAvailable: { reason: "Leave", category: "Personal Leave", fromDate: d(0) } });
  const r = await allot(v._id, na._id, PAST);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal((await alt(r.body.data._id)).status, "HISTORICAL");
  assert.equal((await drv(na._id)).availability.status, "NOT_AVAILABLE");
  const gone = await mkVehicle();
  await Vehicle.updateOne({ _id: gone._id }, { $set: { status: "INACTIVE" } });
  assert.equal((await allot(gone._id, null, PAST)).status, 409);
});

test("ON: pickers offer live vehicles and drivers", async () => {
  const v = await mkVehicle();
  const dr = await mkDriver();
  await inUse(v._id, dr._id);
  const t = await rbp();
  const vs = await call(`/vehicle-allotments/vehicles?q=${v.vehicleNo}`, "GET", undefined, t);
  assert.ok(vs.body.data.some((x: any) => x._id === v._id));
  const ds = await call(`/vehicle-allotments/drivers?q=${dr.driverNumber}`, "GET", undefined, t);
  assert.ok(ds.body.data.some((x: any) => x._id === dr._id));
});

test("ON: a project vehicle holds one current allotment; concurrent requests never create two", async () => {
  const v1 = await mkVehicle();
  const v2 = await mkVehicle();
  const pif = proj.vehicles[pn++].pifNumber;
  const live1 = await mkVehicle();
  await inUse(live1._id, null);
  await Vehicle.updateOne({ _id: v1._id }, { $set: { "availability.status": "IN_USE" } });
  const t = await rbp();
  const one = (vid: string) => call("/vehicle-allotments", "POST", { vehicleId: vid, pifNumber: pif, ...sched(), ...PAST }, t);
  const out = await Promise.all([one(v1._id), one(v2._id), one(v1._id), one(v2._id)]);
  assert.ok(out.filter((x) => x.status === 201).length <= 1, JSON.stringify(out.map((x) => x.status)));
  assert.ok((await VehicleAllotment.countDocuments({ pifNumber: pif, status: { $in: ["ACTIVE", "HISTORICAL"] } })) <= 1);
  // an entry for the same PIF afterwards is refused whatever its kind
  const again = await one(v1._id);
  assert.equal(again.status, out.some((x) => x.status === 201) ? 409 : again.status);
});

test("ON: a historical allotment can be released without touching the live vehicle", async () => {
  const v = await mkVehicle();
  await inUse(v._id, null);
  const r = await allot(v._id, null, PAST);
  const id = r.body.data._id as string;
  const before = await veh(v._id);
  const rel = await call(`/vehicle-allotments/${id}/release`, "POST", { remarks: "entry done" }, await rbp());
  assert.equal(rel.status, 200, JSON.stringify(rel.body));
  assert.equal((await alt(id)).status, "RELEASED");
  assert.deepEqual(await veh(v._id), before);
});

test("OFF: production restrictions are unchanged", async () => {
  dataEntry.enabled = false;
  try {
    const v = await mkVehicle();
    const dr = await mkDriver();
    await call("/vehicle-allotments", "POST", { vehicleId: v._id, pifNumber: proj.vehicles[pn++].pifNumber, driverId: dr._id, ...sched() }, await rbp()).then((x) => assert.equal(x.status, 201, JSON.stringify(x.body)));
    const t = await rbp();
    const vs = await call(`/vehicle-allotments/vehicles?q=${v.vehicleNo}`, "GET", undefined, t);
    assert.equal(vs.body.data.length, 0); // in use: not offered
    const ds = await call(`/vehicle-allotments/drivers?q=${dr.driverNumber}`, "GET", undefined, t);
    assert.equal(ds.body.data.length, 0);
    const busyV = await call("/vehicle-allotments", "POST", { vehicleId: v._id, pifNumber: proj.vehicles[pn++].pifNumber, ...sched() }, t);
    assert.equal(busyV.status, 409);
    assert.match(busyV.body.message, /already in use/);
    const v2 = await mkVehicle();
    const busyD = await call("/vehicle-allotments", "POST", { vehicleId: v2._id, pifNumber: proj.vehicles[pn++].pifNumber, driverId: dr._id, ...sched() }, t);
    assert.equal(busyD.status, 409);
    assert.equal((await veh(v2._id)).availability.status, "AVAILABLE");
    assert.equal(await VehicleAllotment.countDocuments({ status: "HISTORICAL", vehicle: { $in: [v._id, v2._id] } }), 0);
  } finally { dataEntry.enabled = true; }
});

// an approved project vehicle whose project ends `endsIn` days from today
const projectEnding = async (endsIn: number) => {
  const r = await call("/tracking", "POST", { projectType: "SIGNAGE", details: { projectCode: "12000001", client: "Delta Foods", location: "Salem", date: d(-30), fromDate: d(-30), toDate: d(endsIn), numberOfVehicles: 1, vehicleTypes: [{ code: "CENTRE_NO_ROOF", quantity: 1 }] } }, (await T()).rsop);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const p = await perVehicleTrackups<any>(r.body.data);
  const tv = p.vehicles[0];
  await Budget.create({ budgetNumber: budgetNo(), vehicle: tv._id, project: p._id, data: {}, total: 1000, currentVersion: 1, approvalStatus: "APPROVED", approvedVersion: 1, createdBy: "RBP", updatedBy: "RBP" });
  return tv;
};
// a past entry with no schedule, so only the project's end date could release it
const entry = async (pifNumber: string, vehicleId: string, driverId?: string) =>
  call("/vehicle-allotments", "POST", { vehicleId, pifNumber, ...(driverId ? { driverId } : {}), allottedDate: d(-20), allottedTime: "09:00" }, await rbp());
const runSchedulers = async () => {
  await runAvailabilityJob();
  await runDriverAvailabilityJob();
};

test("ON: a free vehicle and driver on an ended project are historical, and stay visible after the scheduler", async () => {
  const v = await mkVehicle();
  const dr = await mkDriver();
  const tv = await projectEnding(-1);
  const vBefore = await veh(v._id);
  const dBefore = await drv(dr._id);

  const r = await entry(tv.pifNumber, v._id, dr._id);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  await runSchedulers();

  const h = await alt(r.body.data._id);
  assert.equal(h.status, "HISTORICAL");
  assert.equal(h.activeDriver, undefined);
  assert.deepEqual(await veh(v._id), vBefore);
  assert.deepEqual(await drv(dr._id), dBefore);

  const t = await rbp();
  const main = await call(`/vehicle-allotments/projects?q=${tv.pifNumber}`, "GET", undefined, t);
  const row = main.body.data.items.find((i: any) => i.pifNumber === tv.pifNumber);
  assert.equal(row.allotment._id, r.body.data._id);
  assert.equal(row.allotment.historical, true);
  assert.equal(row.allotment.driver.driverNumber, dr.driverNumber);
  const history = await call(`/vehicle-allotments?pifNumber=${tv.pifNumber}`, "GET", undefined, t);
  assert.deepEqual(history.body.data.items.map((i: any) => [i._id, i.status]), [[r.body.data._id, "HISTORICAL"]]);
});

test("ON: live assignments survive a historical entry and a scheduler run", async () => {
  const v = await mkVehicle();
  const dr = await mkDriver();
  const live = await inUse(v._id, dr._id);
  const vBefore = await veh(v._id);
  const dBefore = await drv(dr._id);

  const r = await entry((await projectEnding(-1)).pifNumber, v._id, dr._id);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  await runSchedulers();

  assert.equal((await alt(r.body.data._id)).status, "HISTORICAL");
  assert.deepEqual(await veh(v._id), vBefore);
  assert.deepEqual(await drv(dr._id), dBefore);
  assert.equal((await alt(live._id)).status, "ACTIVE");
});

test("ON: a project ending today has not ended, even with a past next-available date", async () => {
  const v = await mkVehicle();
  const tv = await projectEnding(0);
  const r = await call("/vehicle-allotments", "POST", { vehicleId: v._id, pifNumber: tv.pifNumber, allottedDate: d(-20), allottedTime: "09:00", nextAvailableDate: d(-10), nextAvailableTime: "09:00" }, await rbp());
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal((await alt(r.body.data._id)).status, "ACTIVE");
});

test("OFF: an ended project is still a normal live allotment", async () => {
  const v = await mkVehicle();
  const tv = await projectEnding(-1);
  dataEntry.enabled = false;
  try {
    const r = await call("/vehicle-allotments", "POST", { vehicleId: v._id, pifNumber: tv.pifNumber, ...sched() }, await rbp());
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await alt(r.body.data._id)).status, "ACTIVE");
    assert.equal((await veh(v._id)).availability.status, "IN_USE");
  } finally { dataEntry.enabled = true; }
});

// a HISTORICAL record whose vehicle and driver are live on another project, plus a second live pair to switch to
const historicalWithLive = async () => {
  const [v1, v2, d1, d2] = [await mkVehicle(), await mkVehicle(), await mkDriver(), await mkDriver()];
  const live = [await inUse(v1._id, d1._id), await inUse(v2._id, d2._id)];
  const r = await entry((await projectEnding(-1)).pifNumber, v1._id, d1._id);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { v1, v2, d1, d2, live, id: r.body.data._id as string };
};
const liveState = async (o: { v1: any; v2: any; d1: any; d2: any; live: any[] }) => ({
  vehicles: [await veh(o.v1._id), await veh(o.v2._id)], drivers: [await drv(o.d1._id), await drv(o.d2._id)],
  allotments: [await alt(o.live[0]._id), await alt(o.live[1]._id)],
  histories: [await VehicleHistory.countDocuments({ vehicle: { $in: [o.v1._id, o.v2._id] } }), await DriverHistory.countDocuments({ driver: { $in: [o.d1._id, o.d2._id] } })],
});
const changeVeh = async (id: string, vehicleId: string) => call(`/vehicle-allotments/${id}/change-vehicle`, "POST", { vehicleId, reason: "Wrong vehicle typed" }, await rbp());
const changeDrv = async (id: string, driverId: string) => call(`/vehicle-allotments/${id}/change-driver`, "POST", { driverId, reason: "Wrong driver typed" }, await rbp());

test("ON: vehicle and driver of a historical record are corrected in place, leaving every live assignment alone", async () => {
  const o = await historicalWithLive();
  const before = await liveState(o);
  const rows = await VehicleAllotment.countDocuments();

  const rv = await changeVeh(o.id, o.v2._id);
  assert.equal(rv.status, 200, JSON.stringify(rv.body));
  const rd = await changeDrv(o.id, o.d2._id);
  assert.equal(rd.status, 200, JSON.stringify(rd.body));
  await runSchedulers();

  const h = await alt(o.id);
  assert.equal(h.status, "HISTORICAL");
  assert.equal(h.activeDriver, undefined);
  assert.deepEqual([String(h.vehicle), h.vehicleNo, h.changedFromVehicleNo], [o.v2._id, o.v2.vehicleNo, o.v1.vehicleNo]);
  assert.deepEqual([String(h.driver), h.driverNumber], [o.d2._id, o.d2.driverNumber]);
  assert.equal(await VehicleAllotment.countDocuments(), rows); // no new row
  assert.deepEqual(await liveState(o), before);
  const ev = await events(o.id);
  assert.deepEqual(ev.map((e) => e.action), ["ALLOTTED", "DRIVER_ASSIGNED", "VEHICLE_CHANGED", "DRIVER_CHANGED"]);
  assert.equal(ev[3].details.from.driverId, o.d1._id);
  const detail = await call(`/vehicle-allotments/${o.id}`, "GET", undefined, await rbp());
  assert.equal(detail.body.data.original.vehicleNo, o.v1.vehicleNo);
});

test("ON: historical corrections still check the driver eligibility and refuse the vehicle already on the row", async () => {
  const o = await historicalWithLive();
  assert.equal((await changeVeh(o.id, o.v1._id)).status, 400);
  const gone = await mkDriver();
  await Driver.updateOne({ _id: gone._id }, { $set: { status: "INACTIVE" } });
  assert.equal((await changeDrv(o.id, gone._id)).status, 409);
  assert.equal((await changeDrv(o.id, o.d1._id)).status, 400);
  const ext = await call(`/vehicle-allotments/${o.id}/schedule`, "PUT", sched(), await rbp());
  assert.equal(ext.status, 409);
});

test("ON: changing an ACTIVE allotment still replaces the row and moves the live holds", async () => {
  const [v1, v2, d1, d2] = [await mkVehicle(), await mkVehicle(), await mkDriver(), await mkDriver()];
  const live = await inUse(v1._id, d1._id);
  const rv = await changeVeh(live._id, v2._id);
  assert.equal(rv.status, 200, JSON.stringify(rv.body));
  assert.equal((await alt(live._id)).status, "CHANGED");
  assert.equal((await veh(v1._id)).availability.status, "AVAILABLE");
  assert.equal((await veh(v2._id)).availability.status, "IN_USE");
  const rd = await changeDrv(rv.body.data._id, d2._id);
  assert.equal(rd.status, 200, JSON.stringify(rd.body));
  assert.equal((await drv(d1._id)).availability.status, "AVAILABLE");
  assert.equal((await drv(d2._id)).availability.status, "IN_USE");
});

test("change and release events name the driver, not the allotment, so the travel deduction reaches the replaced driver", async () => {
  const [v, d1, d2] = [await mkVehicle(), await mkDriver(), await mkDriver()];
  const live = await inUse(v._id, d1._id);
  const r = await call(`/vehicle-allotments/${live._id}/change-driver`, "POST", { driverId: d2._id, reason: "Replaced", travelAmountDeduction: 250 }, await rbp());
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(await pendingDriverChange(d1._id).then((p) => [p.amount, p.events.length]), [250, 1]);
  assert.equal((await pendingDriverChange(d2._id)).amount, 0);
  assert.equal((await call(`/vehicle-allotments/${live._id}/release`, "POST", {}, await rbp())).status, 200);
  assert.equal((await events(live._id)).find((e) => e.action === "DRIVER_RELEASED").details.driverId, d2._id);
});

test("OFF: a historical record cannot be changed", async () => {
  const o = await historicalWithLive();
  const before = await alt(o.id);
  dataEntry.enabled = false;
  try {
    assert.equal((await changeVeh(o.id, o.v2._id)).status, 409);
    assert.equal((await changeDrv(o.id, o.d2._id)).status, 409);
    assert.deepEqual(await alt(o.id), before);
  } finally { dataEntry.enabled = true; }
});

test("historical allotments can be paid and settled, with data entry mode ON and OFF, leaving live assignments alone", async () => {
  for (const mode of [true, false]) {
    dataEntry.enabled = true;
    const v = await mkVehicle();
    const dr = await mkDriver();
    const live = await inUse(v._id, dr._id);
    const past = await allot(v._id, dr._id, PAST);
    assert.equal(past.status, 201, JSON.stringify(past.body));
    const h = await alt(past.body.data._id);
    const tv = String(h.trackingVehicle);
    const before = [await veh(v._id), await drv(dr._id), await alt(live._id), h];
    dataEntry.enabled = mode;
    try {
      const t = await rbp();
      const rsa = await login("RSA", "RSA", "pass4");
      const ids = async (path: string, token = t) => (await call(path, "GET", undefined, token)).body.data.items.map((x: any) => x.trackingVehicle);
      assert.ok((await ids("/rsa/projects?limit=100", rsa)).includes(tv), "RSA payment entry");
      const only = await ids("/settlements/projects?historical=true&limit=100");
      assert.ok(only.includes(tv), "previous daily payment");
      assert.ok(!only.includes(String(live.trackingVehicle)));
      assert.ok((await ids("/settlements/projects?kind=final&limit=100")).includes(tv), "final settlement");
      // On Road Vehicles: listed although never cleared or delivered; a live undelivered allotment is not
      const road = async (token = t) => (await call(`/settlements/on-road?q=${h.pifNumber}`, "GET", undefined, token)).body.data.items;
      const [row] = await road();
      assert.deepEqual([row.trackingVehicle, row.historical, row.vehicleNo, row.driverNumber, row.dailyPayments.count, row.finalSettlement], [tv, true, v.vehicleNo, dr.driverNumber, 0, null]);
      assert.equal((await road(rsa)).length, 1);
      assert.ok(!(await ids("/settlements/on-road?limit=100")).includes(String(live.trackingVehicle)));
      for (const token of [(await T()).rsop, (await T()).rsom]) assert.equal((await call("/settlements/on-road", "GET", undefined, token)).status, 403);
      assert.equal((await call(`/settlements/projects/${tv}`, "GET", undefined, (await T()).rsop)).status, 403);
      const old = await call(`/settlements/projects/${tv}/previous-data`, "POST", { fromDate: d(-10), toDate: d(-9), paymentDate: d(-8), paymentMode: "CASH", referenceNumber: `HIST-${mode}`, salaryAdvance: "300", dieselEntries: [], expenses: [], submit: true, idempotencyKey: `hist-previous-${mode}` }, rsa);
      assert.equal(old.status, 201, JSON.stringify(old.body));
      const c = (await call(`/settlements/projects/${tv}`, "GET", undefined, t)).body.data;
      assert.equal(c.suspense.total, 300);
      assert.deepEqual(c.previousPayments.map((p: any) => [p.source, p.amount]), [["DAILY", 300]]);
      assert.deepEqual([c.pifNumber, c.vehicleNo, c.driverNumber], [h.pifNumber, v.vehicleNo, dr.driverNumber]);
      const paid = await call(`/settlements/projects/${tv}/daily`, "POST", { fromDate: d(0), toDate: d(0), foodAmount: "100", idempotencyKey: `hist-daily-${mode}` }, t);
      assert.equal(paid.status, 201, JSON.stringify(paid.body));
      assert.deepEqual([paid.body.data.trackingVehicle, paid.body.data.pifNumber], [tv, h.pifNumber]);
      const early = await call(`/settlements/projects/${tv}/final`, "POST", { fixedMileage: "8", perDaySalary: "500", perDayFood: "250", onRoadDays: "1", suspenseAmount: "300", idempotencyKey: `hist-early-${mode}` }, t);
      assert.equal(early.status, 409, "a historical final needs the UTR too");
      assert.match(early.body.message, /no UTR/);
      await addReferences((method, path, body) => call(path, method, body, rsa), tv);
      const final = await call(`/settlements/projects/${tv}/final`, "POST", { fixedMileage: "8", perDaySalary: "500", perDayFood: "250", onRoadDays: "1", suspenseAmount: "300", idempotencyKey: `hist-final-${mode}` }, t);
      assert.equal(final.status, 201, JSON.stringify(final.body));
      assert.deepEqual([final.body.data.trackingVehicle, final.body.data.driverNumber, final.body.data.vehicleNo], [tv, dr.driverNumber, v.vehicleNo]);
      assert.equal(final.body.data.amount, 450);
      const again = await call(`/settlements/projects/${tv}/final`, "POST", { fixedMileage: "8", perDaySalary: "500", onRoadDays: "1", suspenseAmount: "300", idempotencyKey: `hist-again-${mode}` }, t);
      assert.equal(again.status, 409, "one final settlement only");
      const shown = (await call(`/settlements/projects/${tv}`, "GET", undefined, t)).body.data.previousPayments;
      assert.deepEqual(shown.map((p: any) => p.source).sort(), ["DAILY", "DAILY", "FINAL"]);
      assert.deepEqual(await road(), [], "a final-settled vehicle leaves On Road Vehicles (it stays in Final Settlement)");
      assert.deepEqual([await veh(v._id), await drv(dr._id), await alt(live._id), await alt(h._id)], before);
    } finally {
      dataEntry.enabled = true;
    }
  }
});

test("ON: a driver can be assigned later to a historical allotment entered without one; nothing live changes", async () => {
  const t = await rbp();
  const v = await mkVehicle();
  const dr = await mkDriver();
  const live = await inUse(v._id, dr._id);
  const h = (await allot(v._id, null, PAST)).body.data;
  assert.equal((await alt(h._id)).status, "HISTORICAL");
  const before = [await veh(v._id), await drv(dr._id), await alt(live._id)];
  const assign = (driverId: string) => call(`/vehicle-allotments/${h._id}/assign-driver`, "POST", { driverId, eventDate: "2024-03-10", eventTime: "09:00" }, t);
  dataEntry.enabled = false;
  try {
    assert.equal((await assign(dr._id)).status, 409); // production mode: historical records are closed
  } finally {
    dataEntry.enabled = true;
  }
  const r = await assign(dr._id); // the driver is live elsewhere
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const after = await alt(h._id);
  assert.deepEqual([after.status, String(after.driver), after.activeDriver], ["HISTORICAL", dr._id, undefined]);
  assert.equal(after.driverAssignedAt.toISOString(), at("2024-03-10", "09:00").toISOString());
  assert.deepEqual([await veh(v._id), await drv(dr._id), await alt(live._id)], before);
  assert.equal((await events(h._id)).filter((e) => e.action === "DRIVER_ASSIGNED").length, 1);
  assert.ok(await mongoose.connection.collection("clearances").findOne({ trackingVehicle: after.trackingVehicle }), "sent to RSA clearance");
  assert.equal((await assign((await mkDriver())._id)).status, 409); // already has one: Change Driver
});

test.after(async () => { await new Promise((r) => server.close(r)); await mongoose.disconnect(); });
