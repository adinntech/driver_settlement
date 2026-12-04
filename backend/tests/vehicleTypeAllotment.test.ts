/* eslint-disable @typescript-eslint/no-explicit-any */
// A project vehicle only takes an available vehicle of exactly its type, whichever way it is allocated.
process.env.ROADSHOW = "on";
process.env.MONGO_URI = "mongodb://127.0.0.1:27017/driver_settlement_test_vehicle_type";
process.env.JWT_SECRET = "test-secret";
process.env.STORAGE_TYPE = "local";

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

const { config: cfg } = await import("../src/config/index.js");
cfg.mongoUri = process.env.MONGO_URI!;
cfg.env = "test";
const { connectDB } = await import("../src/db/connect.js");
const { createTracking } = await import("../src/services/tracking.service.js");
const { createVehicle, updateVehicle } = await import("../src/services/vehicle.service.js");
const { allotVehicle, changeVehicle, searchAvailableVehicles } = await import("../src/services/allotment.service.js");
const { Budget } = await import("../src/models/Budget.js");
const { Vehicle } = await import("../src/models/Vehicle.js");
const { VehicleAllotment } = await import("../src/models/VehicleAllotment.js");
const { VEHICLE_TYPE_NAMES } = await import("../src/utils/vehicleTypes.js");
const { todayIst, addDaysYmd } = await import("../src/utils/dates.js");

const WANT = "Centre Portion Without Roof";
const d = (n: number) => addDaysYmd(todayIst(), n);
const schedule = { allottedDate: d(0), allottedTime: "00:00", expectedReleaseDate: d(3), expectedReleaseTime: "20:00", nextAvailableDate: d(4), nextAvailableTime: "09:00" };
let tvs: any[] = [];
let seq = 0;
const payload = (type: string, over: object = {}) => ({
  vehicleNo: `TN01VT${1000 + seq++}`, make: "Tata", model: "Ace", type, yearOfManufacture: 2022, purchaseDate: "2022-06-15",
  currentRunning: 1, totalRunning: 2, fc: [], insurance: [], rtoPermission: [], policePermission: [], permit: [], availability: { status: "AVAILABLE", availableFromDate: d(-1), availableFromTime: "09:00" }, ...over,
});
const vehicle = (type: string) => createVehicle(payload(type), "RBP") as Promise<any>;
const found = async (pif?: string) => (await searchAvailableVehicles("", 25, new Date(), pif)).map((v) => v.vehicleNo).sort();
const allot = (v: any, tv: any) => allotVehicle({ pifNumber: tv.pifNumber, vehicleId: String(v._id), ...schedule }, "RBP") as Promise<any>;

before(async () => {
  await connectDB();
  assert.match(mongoose.connection.name, /_test_/);
  await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
  const project: any = await createTracking({ id: String(new mongoose.Types.ObjectId()), username: "RSOP" }, {
    projectType: "SIGNAGE",
    details: { projectCode: "60000001", date: todayIst(), client: "Typed", location: "Salem", numberOfVehicles: 3, vehicleTypes: [{ code: "CENTRE_NO_ROOF", quantity: 3 }], fromDate: todayIst(), toDate: d(3) },
  });
  tvs = project.vehicles;
  for (const [i, tv] of tvs.entries())
    await Budget.create({ budgetNumber: `BUD-VT-${i}`, vehicle: tv._id, project: project._id, data: {}, total: 1, currentVersion: 1, createdBy: "RBP", updatedBy: "RBP", approvalStatus: "APPROVED", approvedVersion: 1 });
});
after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test("every vehicle type can be saved; a final record needs one of them", async () => {
  for (const type of VEHICLE_TYPE_NAMES) assert.equal((await vehicle(type)).type, type);
  await assert.rejects(vehicle(""), /Type is required/);
  await assert.rejects(vehicle("Dynamic"), /Type must be one of/);
  await Vehicle.deleteMany({});
});

test("only available vehicles of the exact type are offered and accepted", async () => {
  const [a, b, c] = [await vehicle(WANT), await vehicle(WANT), await vehicle(WANT)];
  const other = await vehicle("L Model Box Roof");
  const legacy = await vehicle(WANT);
  await Vehicle.collection.updateOne({ _id: legacy._id }, { $set: { type: "Dynamic" } }); // saved before this list
  const busy = await vehicle(WANT);
  await Vehicle.updateOne({ _id: busy._id }, { "availability.status": "ISSUE" });
  const [one, two, three] = tvs;

  assert.deepEqual(await found(one.pifNumber), [a.vehicleNo, b.vehicleNo, c.vehicleNo].sort());
  assert.deepEqual(await found("PIF-99999"), [], "unknown project vehicle");
  for (const wrong of [other, legacy]) await assert.rejects(allot(wrong, one), /needs "Centre Portion Without Roof"/);
  await assert.rejects(allot(busy, one), /Vehicle/);
  assert.equal(await VehicleAllotment.countDocuments({}), 0);

  const first = await allot(a, one);
  assert.deepEqual(await found(two.pifNumber), [b.vehicleNo, c.vehicleNo].sort(), "the allotted vehicle is gone");
  await assert.rejects(allot(a, two), /Vehicle/);
  await assert.rejects(changeVehicle(String(first._id), { vehicleId: String(other._id), reason: "Breakdown" }, "RBP"), /needs "Centre/);
  assert.equal((await changeVehicle(String(first._id), { vehicleId: String(b._id), reason: "Breakdown" }, "RBP") as any).vehicleNo, b.vehicleNo);

  // "In Use" set from Vehicle Management is checked the same way
  const inUse = { status: "IN_USE", project: { pifNumber: two.pifNumber }, ...schedule };
  const same = (v: any, over: object) => ({ ...payload(v.type), vehicleNo: v.vehicleNo, ...over });
  await assert.rejects(updateVehicle(String(other._id), same(other, { availability: inUse, eventDate: d(0), eventTime: "00:00" }), "RBP"), /needs "Centre/);
  await assert.rejects(createVehicle(payload("Innovation", { availability: { ...inUse, project: { pifNumber: three.pifNumber } } }), "RBP"), /needs "Centre/);
  await updateVehicle(String(c._id), same(c, { availability: inUse, eventDate: d(0), eventTime: "00:00" }), "RBP");
  await assert.rejects(updateVehicle(String(c._id), same(c, { type: "Innovation", availability: inUse, eventDate: d(0), eventTime: "00:00" }), "RBP"), /needs "Centre/);
});
