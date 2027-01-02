/* eslint-disable @typescript-eslint/no-explicit-any */
process.env.MONGO_URI = "mongodb://127.0.0.1:27017/driver_settlement_test_enddate_retention";
process.env.JWT_SECRET = "test-secret";
process.env.STORAGE_TYPE = "local";

import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

// SAFETY: modules are imported dynamically after the config points at the throw-away test database.
const { config: cfg } = await import("../src/config/index.js");
cfg.mongoUri = "mongodb://127.0.0.1:27017/driver_settlement_test_enddate_retention";
(await import("../src/config/dataEntry.js")).dataEntry.enabled = false;
const { connectDB } = await import("../src/db/connect.js");
const { Vehicle, VehicleHistory } = await import("../src/models/Vehicle.js");
const { VehicleAllotment } = await import("../src/models/VehicleAllotment.js");
const { Notification } = await import("../src/models/Approval.js");
const { releaseDueVehicles } = await import("../src/services/availability.service.js");
const { deleteExpiredNotifications, listNotifications } = await import("../src/services/notification.service.js");
const { runNotificationCleanup } = await import("../src/jobs/availabilityScheduler.js");

const NOW = new Date("2026-12-08T06:30:00Z"); // 08-Dec-2026 12:00 IST
const oid = () => new mongoose.Types.ObjectId();

/** An In Use vehicle on a ticket ending `endDate`, with no Next Available moment, and its ACTIVE allotment (settlement not done). */
async function onTicket(no: string, endDate: string, extra: Record<string, unknown> = {}) {
  const _id = oid();
  const pif = `PIF-${no}`;
  await Vehicle.collection.insertOne({
    _id, vehicleNo: no, status: "ACTIVE", revision: 1, createdBy: "RBP", updatedBy: "RBP",
    availability: { status: "IN_USE", project: { pifNumber: pif, trackupNumber: `JS-${no}`, startDate: "2026-12-01", endDate }, nextAvailableAt: null, ...extra },
  } as any);
  await VehicleAllotment.collection.insertOne({ trackingVehicle: oid(), vehicle: _id, vehicleNo: no, pifNumber: pif, trackupNumber: `JS-${no}`, status: "ACTIVE", projectEnd: endDate, allottedAt: new Date("2026-12-01") } as any);
  return _id;
}
const status = async (id: unknown) => ((await Vehicle.findById(id).lean()) as any).availability;

test("setup", async () => {
  await connectDB();
  assert.match(mongoose.connection.name, /_test_/);
  await mongoose.connection.dropDatabase();
  await Promise.all([Vehicle.init(), VehicleHistory.init(), VehicleAllotment.init(), Notification.init()]);
});

test("vehicle: Available 3 working hours after the ticket end date (Complete clicked: at midnight), settlement pending or not; ending today stays In Use", async () => {
  const ended = await onTicket("TN01AA0001", "2026-12-07");
  const today = await onTicket("TN01AA0002", "2026-12-08");
  const later = await onTicket("TN01AA0003", "2026-12-20");
  const confirmed = await onTicket("TN01AA0009", "2026-12-07");
  await VehicleAllotment.collection.updateOne({ vehicle: confirmed }, { $set: { completionConfirmedAt: new Date() } });
  // 12:00 IST: still inside the buffer (9:30 + 3 hours); the one RBP completed is not buffered
  assert.equal((await releaseDueVehicles(NOW)).released, 1);
  assert.deepEqual([(await status(confirmed)).status, (await status(confirmed)).availableFromTime, (await status(ended)).status], ["AVAILABLE", "00:00", "IN_USE"]);
  const r = await releaseDueVehicles(new Date("2026-12-08T07:00:00Z")); // 12:30 IST
  assert.equal(r.released, 1);
  const a = await status(ended);
  assert.deepEqual([a.status, a.availableFromDate, a.availableFromTime, a.project], ["AVAILABLE", "2026-12-08", "12:30", null]);
  assert.equal((await status(today)).status, "IN_USE");
  assert.equal((await status(later)).status, "IN_USE");
  // the allotment ends but is kept (history preserved), with an AUTO history row
  const al: any = await VehicleAllotment.findOne({ vehicle: ended }).lean();
  assert.equal(al.status, "RELEASED");
  assert.equal(await VehicleHistory.countDocuments({ vehicle: ended, action: "AUTO_AVAILABILITY_UPDATE" }), 1);
  // the day after, the vehicle ending today is released too; a re-run changes nothing more
  assert.equal((await releaseDueVehicles(new Date("2026-12-08T18:31:00Z"))).released, 0);
  assert.equal((await releaseDueVehicles(new Date("2026-12-09T10:30:00Z"))).released, 1);
  assert.equal((await status(today)).status, "AVAILABLE");
  assert.equal((await releaseDueVehicles(new Date("2026-12-09T10:30:00Z"))).released, 0);
});

test("vehicle: another active assignment keeps it In Use; a Next Available moment still governs when set", async () => {
  const held = await onTicket("TN01AA0004", "2026-12-01");
  await VehicleAllotment.collection.updateOne({ vehicle: held }, { $set: { pifNumber: "PIF-OTHER" } }); // its active allotment is another ticket (one per vehicle is enforced by the index)
  const scheduled = await onTicket("TN01AA0005", "2026-12-01", { nextAvailableAt: "2026-12-10T09:00" }); // extended past the end date
  await releaseDueVehicles(NOW);
  assert.equal((await status(held)).status, "IN_USE");
  assert.equal((await status(scheduled)).status, "IN_USE");
});

test("scheduler: runs in DATA ENTRY MODE; buffer boundary; explicit future Next Available kept; released vehicle appears in the allotment search", async () => {
  const { dataEntry } = await import("../src/config/dataEntry.js");
  const { runAvailabilityJob } = await import("../src/jobs/availabilityScheduler.js");
  const { searchAvailableVehicles } = await import("../src/services/allotment.service.js");
  dataEntry.enabled = true; // the local default that kept TN99FL2001 In Use
  try {
    const stale = await onTicket("TN02BB0001", "2026-12-03"); // stale In Use, no Next Available, settlement pending
    const explicit = await onTicket("TN02BB0002", "2026-12-03", { nextAvailableAt: "2026-12-10T09:00" });
    assert.deepEqual((await searchAvailableVehicles("TN02BB0001", 10, NOW)).length, 1); // data entry mode also offers a live vehicle (entered as HISTORICAL)
    // 04-Dec 12:29 IST: still In Use
    await runAvailabilityJob(new Date("2026-12-04T06:59:59Z"));
    assert.equal((await status(stale)).status, "IN_USE");
    // 04-Dec 12:30 IST: completed automatically
    await runAvailabilityJob(new Date("2026-12-04T07:00:00Z"));
    const a = await status(stale);
    assert.deepEqual([a.status, a.availableFromDate, a.availableFromTime], ["AVAILABLE", "2026-12-04", "12:30"]);
    assert.equal(((await VehicleAllotment.findOne({ vehicle: stale }).lean()) as any).status, "RELEASED");
    assert.equal((await status(explicit)).status, "IN_USE");
    assert.deepEqual((await searchAvailableVehicles("TN02BB0001", 10, NOW)).map((v) => v.vehicleNo), ["TN02BB0001"]);
  } finally {
    dataEntry.enabled = false;
  }
});

test("notifications: older than 5 days deleted and hidden, newer kept", async () => {
  const user = oid();
  const mk = (key: string, ageH: number) => ({ recipient: user, type: "APPROVAL_PENDING", title: key, message: key, link: "/", dedupeKey: key, read: false, createdAt: new Date(NOW.getTime() - ageH * 3_600_000) });
  await Notification.collection.insertMany([mk("fresh", 1), mk("almost", 5 * 24 - 1), mk("expired", 5 * 24 + 1)] as any[]);
  const list = await listNotifications(String(user), false, NOW);
  assert.deepEqual(list.items.map((n: any) => n.title).sort(), ["almost", "fresh"]);
  assert.equal(list.unread, 2);
  assert.equal(await deleteExpiredNotifications(NOW), 1);
  assert.deepEqual((await Notification.find({}).lean()).map((n: any) => n.title).sort(), ["almost", "fresh"]);
  assert.equal(await runNotificationCleanup(NOW, true), 0); // idempotent
  assert.equal(await runNotificationCleanup(NOW), null); // throttled: at most once an hour
});

test("cleanup", async () => {
  assert.match(mongoose.connection.name, /_test_/);
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
