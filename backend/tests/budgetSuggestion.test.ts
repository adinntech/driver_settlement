/* eslint-disable @typescript-eslint/no-explicit-any */
// Budget suggestion: same project + same vehicle type only, latest usable budget, source never changed.
process.env.MONGO_URI = "mongodb://127.0.0.1:27017/driver_settlement_test_budget_suggestion";
process.env.JWT_SECRET = "test-secret";

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

const { config: cfg } = await import("../src/config/index.js");
cfg.mongoUri = process.env.MONGO_URI!;
cfg.env = "test";
const { connectDB } = await import("../src/db/connect.js");
const { createTracking } = await import("../src/services/tracking.service.js");
const { createBudget, getVehicleBudget, updateBudget } = await import("../src/services/budget.service.js");
const { Budget } = await import("../src/models/Budget.js");
const { todayIst, addDaysYmd } = await import("../src/utils/dates.js");

const actor = { id: String(new mongoose.Types.ObjectId()), username: "RSOP" };
const request = (projectCode: string, quantities: [string, number][], extra: object = {}) => {
  const count = quantities.reduce((s, [, q]) => s + q, 0);
  return createTracking(actor, {
    projectType: "SIGNAGE",
    details: {
      projectCode, date: todayIst(), client: `Client ${projectCode}`, location: "RAMNAD", numberOfVehicles: count,
      vehicleTypes: quantities.map(([code, quantity]) => ({ code, quantity })), fromDate: todayIst(), toDate: addDaysYmd(todayIst(), 3), ...extra,
    },
  }) as Promise<any>;
};
const input = (salaryAmount: number) => ({ onRoadDate: todayIst(), completionDate: addDaysYmd(todayIst(), 1), numberOfDays: 2, mileage: 10, estimatedKmPerDay: 50, fuelRate: 100, foodAmount: 100, totalKm: 0, fromLocation: "Chennai", toLocation: "Madurai", salaryAmount });
const suggestionFor = async (v: any) => (await getVehicleBudget(String(v._id))).suggestion as any;

before(async () => {
  await connectDB();
  assert.match(mongoose.connection.name, /_test_/);
  await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
});
after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test("only the latest usable budget of the same project and vehicle type is suggested, and saving a copy leaves it unchanged", async () => {
  const first = await request("50000001", [["CENTRE_NO_ROOF", 2], ["L_BOX_ROOF", 1]], { state: "My Custom State", location: "Tiny Hamlet" });
  const [a, b, otherType] = first.vehicles;
  assert.deepEqual([first.details.state, first.details.location], ["My Custom State", "Tiny Hamlet"], "typed state and city are saved as entered");
  assert.equal(await suggestionFor(a), null, "nothing to copy yet");

  const budgetA = (await createBudget(String(a._id), input(500), "RBP")).budget as any;
  // a later request under the same Project Code belongs to the same project
  const later = await request("50000001", [["CENTRE_NO_ROOF", 1]], { client: "Client 50000001" });
  const target = later.vehicles[0];
  let s = await suggestionFor(target);
  assert.deepEqual([s.pifNumber, s.budgetNumber, s.data.salaryAmount, s.status], [a.pifNumber, budgetA.budgetNumber, 500, "DRAFT"]);
  assert.equal(await suggestionFor(otherType), null, "another vehicle type");
  assert.equal(await suggestionFor((await request("50000002", [["CENTRE_NO_ROOF", 1]])).vehicles[0]), null, "another project");
  assert.equal((await getVehicleBudget(String(a._id))).suggestion, null, "a vehicle with a budget gets no offer");

  await createBudget(String(b._id), input(600), "RBP");
  assert.equal((await suggestionFor(target)).pifNumber, b.pifNumber, "the latest of several");
  await updateBudget(String(budgetA._id), input(550), "RBP");
  assert.equal((await suggestionFor(target)).pifNumber, a.pifNumber, "latest by last update");

  await Budget.updateOne({ _id: budgetA._id }, { approvalStatus: "REJECTED" });
  assert.equal((await suggestionFor(target)).pifNumber, b.pifNumber, "a rejected budget is skipped");
  await Budget.updateOne({ vehicle: b._id }, { "data.schemaVersion": 1 });
  assert.equal(await suggestionFor(target), null, "an old-layout budget cannot be copied");
  await Budget.updateOne({ vehicle: b._id }, { "data.schemaVersion": 2 });

  const before = await Budget.findOne({ vehicle: b._id }).lean();
  s = await suggestionFor(target);
  const copy = (await createBudget(String(target._id), { ...s.data, salaryAmount: 900 }, "RBP")).budget as any;
  assert.notEqual(copy.budgetNumber, s.budgetNumber);
  assert.deepEqual([String(copy.vehicle), copy.data.salaryAmount], [String(target._id), 900]);
  assert.deepEqual(await Budget.findOne({ vehicle: b._id }).lean(), before, "the source budget is untouched");
});
