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
const { dataEntry } = await import("../src/config/dataEntry.js");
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
const vehicle = (type: string, over: object = {}) => createVehicle(payload(type, over), "RBP") as Promise<any>;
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

test("only available vehicles of the exact type are offered and accepted", async (t) => {
  dataEntry.enabled = false; // production rules: a vehicle in use is neither offered nor accepted (data entry mode enters it as HISTORICAL)
  t.after(() => { dataEntry.enabled = true; });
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

test("TN58BH5459: an Active, Available Now vehicle is found by full or partial number and allotted, whatever available-from was typed (data entry mode)", async () => {
  await Promise.all([Vehicle.deleteMany({}), VehicleAllotment.deleteMany({})]);
  const from = { availability: { status: "AVAILABLE", availableFromDate: d(30), availableFromTime: "09:00" } };
  const v = await vehicle(WANT, { vehicleNo: "TN58BH5459", ...from });
  await vehicle("L Model Box Roof", { vehicleNo: "TN58BH5460", ...from });
  const inactive = await vehicle(WANT, { vehicleNo: "TN58BH5461", ...from });
  await Vehicle.updateOne({ _id: inactive._id }, { status: "INACTIVE" });
  const busy = await vehicle(WANT, { vehicleNo: "TN58BH5462", ...from });
  await Vehicle.updateOne({ _id: busy._id }, { "availability.status": "IN_USE" });
  const pif = tvs[2].pifNumber;
  const search = async (q: string) => (await searchAvailableVehicles(q, 8, new Date(), pif)).map((x) => x.vehicleNo);
  // data entry mode also offers a vehicle live elsewhere (entered as a HISTORICAL allotment); inactive and wrong-type ones stay out
  for (const q of ["TN58BH5459", "tn 58 bh-5459", "5459"]) assert.deepEqual(await search(q), ["TN58BH5459"], q);
  for (const q of ["58BH", ""]) assert.deepEqual(await search(q), ["TN58BH5459", "TN58BH5462"], q);

  dataEntry.enabled = false; // production mode still waits for the available-from moment
  try {
    assert.deepEqual(await search("5459"), []);
    await assert.rejects(allot(v, tvs[2]), /no longer available .*Available from/);
  } finally { dataEntry.enabled = true; }

  assert.equal((await allot(v, tvs[2])).vehicleNo, "TN58BH5459");
  dataEntry.enabled = false; // production rules: an allotted vehicle is not offered and cannot take a second project
  try {
    assert.deepEqual(await search("5459"), [], "allotted vehicles are no longer offered");
    await assert.rejects(allot(v, tvs[1]), /already in use/);
  } finally { dataEntry.enabled = true; }
});
