/* eslint-disable @typescript-eslint/no-explicit-any */
/** DATA ENTRY MODE end to end: what is saved for typed business dates, and what is refused without them. */
process.env.MONGO_URI = "mongodb://127.0.0.1:27017/driver_settlement_test_manual_dates";
process.env.JWT_SECRET = "test-secret";
process.env.RSOP_USERNAME = "RSOP";
process.env.RSOP_PASSWORD = "pass2";
process.env.RBP_USERNAME = "RBP";
process.env.RBP_PASSWORD = "123123";
process.env.RSOM_USERNAME = "RSOM";
process.env.RSOM_PASSWORD = "pass3";
process.env.STORAGE_TYPE = "local";

import test from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import mongoose from "mongoose";

// SAFETY: modules are imported dynamically after the config points at the throw-away test database.
const { config: cfg } = await import("../src/config/index.js");
cfg.mongoUri = "mongodb://127.0.0.1:27017/driver_settlement_test_manual_dates";
cfg.storage.type = "local";
const { dataEntry } = await import("../src/config/dataEntry.js");
const { default: app } = await import("../src/app.js");
const { connectDB } = await import("../src/db/connect.js");
const { seedUsers } = await import("../src/services/auth.service.js");
const { TrackingProject } = await import("../src/models/TrackingProject.js");
const { Budget } = await import("../src/models/Budget.js");
const { Vehicle } = await import("../src/models/Vehicle.js");
const { Driver } = await import("../src/models/Driver.js");
const { VehicleAllotment } = await import("../src/models/VehicleAllotment.js");

let server: Server;
let base = "";
const tk: Record<string, string> = {};
const call = async (role: string, path: string, method = "GET", body?: unknown) => {
  const res = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(tk[role] ? { Authorization: `Bearer ${tk[role]}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as { message: string; data: any } };
};
const ok = (r: { status: number; body: unknown }, status = 200) => assert.equal(r.status, status, JSON.stringify(r.body));
const refused = (r: { status: number; body: { message: string } }, message: RegExp) => {
  assert.equal(r.status, 400, r.body.message);
  assert.match(r.body.message, message);
};
/** An action date typed by the user, and the instant it must be stored as (IST). */
const on = (eventDate: string, eventTime: string) => ({ eventDate, eventTime });
const ist = (date: string, time: string) => new Date(`${date}T${time}:00+05:30`).toISOString();
const iso = (v: unknown) => new Date(v as string).toISOString();
let started = 0;
const systemTime = (v: unknown) => assert.ok(+new Date(v as string) >= started && +new Date(v as string) <= Date.now(), `not the system time: ${v}`);

test.before(async () => {
  await connectDB();
  assert.match(mongoose.connection.name, /_test_/, "refusing to drop a non-test database");
  await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
  await seedUsers();
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  for (const [role, password] of [["RSOP", "pass2"], ["RBP", "123123"], ["RSOM", "pass3"]]) {
    const r = await call(role, "/auth/login", "POST", { role, username: role, password, workspace: "SIGNAGE" });
    ok(r);
    tk[role] = r.body.data.token;
  }
  started = Date.now() - 1000;
});
test.after(async () => {
  await mongoose.connection.dropDatabase();
  await new Promise<void>((r) => server.close(() => r()));
  await mongoose.disconnect();
});

test("request, budget, approval, vehicle, driver and allotment store the typed dates and refuse missing ones", async () => {
  assert.equal(dataEntry.enabled, true);

  // RSOP tracking request
  const request = {
    projectType: "SIGNAGE",
    details: { projectCode: "70000001", date: "2001-05-01", client: "Typed Dates", location: "Salem", numberOfVehicles: 1, vehicleTypes: [{ code: "CENTRE_NO_ROOF", quantity: 1 }], fromDate: "2001-05-02", toDate: "2001-05-07" },
  };
  refused(await call("RSOP", "/tracking", "POST", request), /Request date and time are required/);
  assert.equal(await TrackingProject.countDocuments(), 0);
  const created = await call("RSOP", "/tracking", "POST", { ...request, ...on("2001-05-01", "10:15") });
  ok(created, 201);
  const project: any = await TrackingProject.findById(created.body.data._id).lean();
  assert.equal(iso(project.requestedOn), ist("2001-05-01", "10:15"));
  systemTime(project.createdAt);
  const tv = created.body.data.vehicles[0];

  // RBP budget, submission, RSOM approval
  const budget = {
    vehicleId: tv._id, mileage: 12, estimatedKmPerDay: 150, onRoadDate: "2001-05-02", completionDate: "2001-05-07", sundayHalt: false, numberOfDays: 6,
    dieselAmount: 5000, salaryAmount: 800, salaryUnit: "PER_DAY", foodAmount: 300, foodUnit: "PER_DAY", haltFood: 0,
    tolls: [], others: [], fromLocation: "Chennai", toLocation: "Madurai", totalKm: 900, fuelRate: 96, upDownValue: 50,
  };
  refused(await call("RBP", "/budgets", "POST", budget), /Budget date and time are required/);
  assert.equal(await Budget.countDocuments(), 0);
  const made = await call("RBP", "/budgets", "POST", { ...budget, ...on("2001-05-01", "11:00") });
  ok(made, 201);
  const id = made.body.data.budget._id;
  refused(await call("RBP", `/budgets/${id}/submit`, "POST", {}), /date and time are required/);
  ok(await call("RBP", `/budgets/${id}/submit`, "POST", on("2001-05-01", "11:30")));
  refused(await call("RSOM", `/approvals/${id}/approve`, "POST", { version: 1 }), /date and time are required/);
  assert.equal(((await Budget.findById(id).lean()) as any).approvalStatus, "PENDING");
  ok(await call("RSOM", `/approvals/${id}/approve`, "POST", { version: 1, ...on("2099-01-01", "08:00") }));
  const approved: any = await Budget.findById(id).lean();
  assert.deepEqual([iso(approved.submittedOn), iso(approved.reviewedOn)], [ist("2001-05-01", "11:30"), ist("2099-01-01", "08:00")]);
  systemTime(approved.submittedAt);
  systemTime(approved.reviewedAt);

  // vehicle and driver availability
  const vehicle = { vehicleNo: "TN01MD0001", make: "Tata", model: "Ace", type: "Centre Portion Without Roof", yearOfManufacture: 2000, purchaseDate: "2000-06-15", currentRunning: 1, totalRunning: 2, fc: [], insurance: [], rtoPermission: [], policePermission: [], permit: [] };
  const available = { status: "AVAILABLE", availableFromDate: "2001-04-01", availableFromTime: "09:00" };
  refused(await call("RBP", "/vehicles", "POST", { ...vehicle, availability: { status: "AVAILABLE" } }), /Available from/);
  assert.equal(await Vehicle.countDocuments(), 0);
  const v = await call("RBP", "/vehicles", "POST", { ...vehicle, availability: available });
  ok(v, 201);
  const driver = { driverName: "Typed Driver", driverType: "ACTING_DRIVER", mobileNumber: "9000012345" };
  refused(await call("RBP", "/drivers", "POST", { ...driver, availability: { status: "AVAILABLE" } }), /Available from/);
  assert.equal(await Driver.countDocuments(), 0);
  const d = await call("RBP", "/drivers", "POST", { ...driver, availability: available });
  ok(d, 201);
  for (const saved of [await Vehicle.findById(v.body.data._id).lean(), await Driver.findById(d.body.data._id).lean()] as any[]) {
    assert.deepEqual([saved.availability.availableFromDate, saved.availability.availableFromTime], ["2001-04-01", "09:00"]);
    systemTime(saved.createdAt);
  }

  // only the date is typed: the saved time is the current IST time
  const hm = (ms: number) => new Date(ms + 5.5 * 3600_000).toISOString().slice(11, 16);
  const from = hm(Date.now());
  const dated = await call("RBP", "/drivers", "POST", { ...driver, mobileNumber: "9000012346", availability: { status: "AVAILABLE", availableFromDate: "2001-04-01", availableFromTime: "" } });
  ok(dated, 201);
  const typed: any = ((await Driver.findById(dated.body.data._id).lean()) as any).availability;
  assert.equal(typed.availableFromDate, "2001-04-01");
  assert.ok([from, hm(Date.now())].includes(typed.availableFromTime), typed.availableFromTime);

  // allotment and release
  const allot = { pifNumber: tv.pifNumber, vehicleId: v.body.data._id, driverId: d.body.data._id, expectedReleaseDate: "2001-05-07", expectedReleaseTime: "20:00", nextAvailableDate: "2001-05-08", nextAvailableTime: "09:00" };
  refused(await call("RBP", "/vehicle-allotments", "POST", allot), /Allotment date & time is required/);
  assert.equal(await VehicleAllotment.countDocuments(), 0);
  const a = await call("RBP", "/vehicle-allotments", "POST", { ...allot, allottedDate: "2001-05-02", allottedTime: "07:45" });
  ok(a, 201);
  const release = `/vehicle-allotments/${a.body.data._id}/release`;
  refused(await call("RBP", release, "POST", {}), /Release date and time are required/);
  assert.equal(((await VehicleAllotment.findById(a.body.data._id).lean()) as any).status, "HISTORICAL"); // the 2001 project has ended
  ok(await call("RBP", release, "POST", on("2001-05-07", "21:00")));
  const released: any = await VehicleAllotment.findById(a.body.data._id).lean();
  assert.deepEqual([iso(released.allottedAt), iso(released.releasedAt)], [ist("2001-05-02", "07:45"), ist("2001-05-07", "21:00")]);
  systemTime(released.createdAt);
});
