/* eslint-disable @typescript-eslint/no-explicit-any */
// Campaign Halt & Resume: halt, driver release, same / new driver resume, salary days, payment guards, timeline. Own test database.
process.env.MONGO_URI = "mongodb://127.0.0.1:27017/driver_settlement_test_campaign_halt";
process.env.JWT_SECRET = "test-secret";
for (const [r, p] of [["RBP", "p2"], ["RSOM", "p3"], ["RSA", "p4"], ["RSO", "p5"]]) {
  process.env[`${r}_USERNAME`] = r;
  process.env[`${r}_PASSWORD`] = p;
}
process.env.STORAGE_TYPE = "local";

import test, { after, before } from "node:test";
import { authFor } from "./workspaceToken.js";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import mongoose from "mongoose";
import "./dataEntryUser.js";

const { config: cfg } = await import("../src/config/index.js");
cfg.mongoUri = process.env.MONGO_URI!;
cfg.env = "test";
const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), "ds-campaign-halt-test-"));
cfg.storage.localDir = storageDir;
const { default: app } = await import("../src/app.js");
const { connectDB } = await import("../src/db/connect.js");
const { seedUsers } = await import("../src/services/auth.service.js");
const { seedDevData } = await import("../src/seed/devSeed.js");
const { VehicleAllotment, AllotmentEvent } = await import("../src/models/VehicleAllotment.js");
const { Driver } = await import("../src/models/Driver.js");
const { CampaignHalt } = await import("../src/models/CampaignHalt.js");
const { SettlementPayment } = await import("../src/models/SettlementPayment.js");
const { driverPeriod } = await import("../src/services/driverPeriods.js");
const { assertHaltRules, subtractRanges, addDay } = await import("../src/services/campaignHalt.core.js");

let server: Server;
let base = "";
const tok: Record<string, string> = {};
const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
let al = ""; // allotment id
let tv = "";
let original = "";
let campFrom = "";
let campTo = "";
let haltDate = "";
let vertical = ""; // the workspace of the chosen campaign
const other: Record<string, string> = {}; // tokens of the OTHER workspace

async function api(role: string, method: string, url: string, body?: unknown) {
  const res = await fetch(`${base}${url}`, { method, headers: { "Content-Type": "application/json", ...(await authFor(tok[role], url, body)) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
}
const halt = (date: string, extra: object = {}) => api("RBP", "POST", `/vehicle-allotments/${al}/halt`, { reason: "Client paused the campaign", haltDate: date, ...extra });
const resume = (body: object) => api("RBP", "POST", `/vehicle-allotments/${al}/resume`, body);
const allot = () => VehicleAllotment.findById(al).lean() as Promise<any>;
const campaign = async () => (await api("RBP", "GET", `/vehicle-allotments/${al}/campaign`)).body.data;
const camp = () => ({ fromDate: campFrom, toDate: campTo, sundayHalt: false });

before(async () => {
  await connectDB();
  assert.match(mongoose.connection.name, /_test_/);
  await mongoose.connection.dropDatabase();
  await seedUsers();
  await seedDevData();
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  for (const [role, password] of [["RBP", "p2"], ["RSOM", "p3"], ["RSA", "p4"], ["RSO", "p5"]]) {
    const r = await fetch(`${base}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role, username: role, password, workspace: "SIGNAGE" }) });
    tok[role] = ((await r.json()) as any).data.token;
  }
  const db = mongoose.connection.db!;
  for (const ws of ["SIGNAGE", "ROADSHOW"]) {
    const r = await fetch(`${base}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role: "RBP", username: "RBP", password: "p2", workspace: ws }) });
    other[ws] = ((await r.json()) as any).data.token;
  }
  for (const c of await db.collection("clearances").find({ status: "APPROVED", deliveryStatus: "DELIVERED" }).toArray()) {
    const a: any = await db.collection("vehicleallotments").findOne({ _id: c.allotment, status: "ACTIVE", activeDriver: { $type: "objectId" } });
    if (!a) continue;
    const p: any = await db.collection("trackingprojects").findOne({ _id: a.project });
    const from = p?.projectType === "ROADSHOW" ? p.details?.startDate : p?.details?.fromDate;
    const to = p?.projectType === "ROADSHOW" ? p.details?.endDate : p?.details?.toDate;
    if (from && to && from <= addDay(today, -3) && to >= today) { al = String(a._id); tv = String(a.trackingVehicle); original = String(a.driver); campFrom = from; campTo = to; vertical = p.projectType; break; }
  }
  assert.ok(al, "the dev seed has an on-road vehicle mid-campaign");
  haltDate = addDay(today, -2);
  tok.RBP = other[vertical]; // the campaign's own workspace
});
after(async () => {
  server.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  fs.rmSync(storageDir, { recursive: true, force: true });
});

test("range helpers", () => {
  assert.deepEqual(subtractRanges([{ from: "2026-01-01", to: "2026-01-10" }], [{ from: "2026-01-04", to: "2026-01-06" }]), [{ from: "2026-01-01", to: "2026-01-03" }, { from: "2026-01-07", to: "2026-01-10" }]);
  assert.deepEqual(subtractRanges([{ from: "2026-01-01", to: "2026-01-10" }], [{ from: "2025-12-01", to: "2026-02-01" }]), []);
});

test("a final settlement closes the campaign to halts; a halt cannot start on a day a payment already covers", async () => {
  const oid = new mongoose.Types.ObjectId(tv);
  const fin = await SettlementPayment.findOne({ trackingVehicle: tv, category: "FINAL", status: { $ne: "REJECTED" } }).setOptions({ withDeleted: true }).lean();
  if (fin) {
    const r = await halt(today);
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.match(r.body.message, /final settlement/);
    await SettlementPayment.collection.deleteMany({ trackingVehicle: oid, category: "FINAL" });
  }
  const last: any = await SettlementPayment.findOne({ trackingVehicle: tv, category: "DAILY", status: { $ne: "REJECTED" } }).sort({ toDate: -1 }).lean();
  if (last) {
    const r = await halt(last.toDate < today ? last.toDate : today);
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.match(r.body.message, /already covers/);
  }
  assert.equal(await CampaignHalt.countDocuments({}), 0);
  await SettlementPayment.collection.deleteMany({ trackingVehicle: oid }); // the rest of the file halts this vehicle from a clean payment history
});

test("workspace isolation: the other workspace cannot see, halt or read the campaign", async () => {
  const foreign = vertical === "ROADSHOW" ? "SIGNAGE" : "ROADSHOW";
  const call = async (method: string, url: string, body?: unknown) => {
    const res = await fetch(`${base}${url}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${other[foreign]}` }, body: body === undefined ? undefined : JSON.stringify(body) }); // plain login: no workspace switching
    return res.status;
  };
  assert.equal(await call("POST", `/vehicle-allotments/${al}/halt`, { reason: "x", haltDate }), 404);
  assert.equal(await call("GET", `/vehicle-allotments/${al}/campaign`), 404);
  assert.equal(await call("POST", `/vehicle-allotments/${al}/resume`, { option: "SAME", salaryIncluded: false }), 404);
  assert.equal(await CampaignHalt.countDocuments({}), 0);
  assert.equal((await allot()).campaignState, undefined);
});

test("halt validation", async () => {
  assert.equal((await api("RBP", "POST", `/vehicle-allotments/${al}/halt`, { haltDate })).status, 400, "reason is required");
  assert.equal((await api("RBP", "POST", `/vehicle-allotments/${al}/halt`, { reason: "x" })).status, 400, "date is required");
  assert.equal((await halt(addDay(today, 1))).status, 400, "not in the future");
  assert.equal((await halt(addDay(campFrom, -1))).status, 400, "not before the campaign");
  assert.equal((await halt(haltDate, { expectedResumeDate: addDay(haltDate, -1) })).status, 400, "expected resume before halt");
  assert.equal((await api("RSA", "POST", `/vehicle-allotments/${al}/halt`, { reason: "x", haltDate })).status, 403, "RBP only");
  assert.equal(await CampaignHalt.countDocuments({}), 0, "nothing was written by a refused halt");
});

test("halt: allotment HALTED, driver released and free, history kept, normal driver actions blocked", async () => {
  const r = await halt(haltDate, { expectedResumeDate: today, remarks: "Rain" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.state, "HALTED");
  const a = await allot();
  assert.equal(a.campaignState, "HALTED");
  assert.equal(a.activeDriver, undefined);
  assert.equal(String(a.driver), original, "the original driver stays on the record");
  assert.equal((await Driver.findById(original).lean() as any).availability.status, "AVAILABLE");
  assert.equal((await halt(haltDate)).status, 409, "already halted");
  assert.equal((await api("RBP", "POST", `/vehicle-allotments/${al}/assign-driver`, { driverId: original })).status, 409);
  assert.equal((await api("RBP", "POST", `/vehicle-allotments/${al}/change-driver`, { driverId: original, reason: "x" })).status, 409, "Change Driver is only reachable through Resume");
  const events = await AllotmentEvent.find({ allotment: al }).lean() as any[];
  assert.ok(events.some((e) => e.action === "CAMPAIGN_HALTED") && events.some((e) => e.action === "DRIVER_RELEASED"));
});

test("payments: none accrue on halted days, final settlement blocked while halted", async () => {
  await assert.rejects(assertHaltRules(tv, "DAILY", haltDate, today), /overlaps the halted days/);
  await assert.rejects(assertHaltRules(tv, "DAILY", today, addDay(today, 5)), /overlaps/, "an open halt runs until resume");
  await assertHaltRules(tv, "DAILY", campFrom, addDay(haltDate, -1));
  await assert.rejects(assertHaltRules(tv, "FINAL", campFrom, campTo), /halted/);
  const p = await driverPeriod(tv, original, camp());
  assert.ok(p && p.to! < haltDate, "salary days stop the day before the halt");
});

test("resume, same driver busy elsewhere: refused, campaign stays halted", async () => {
  await Driver.updateOne({ _id: original }, { $set: { "availability.status": "IN_USE", "availability.project": { trackupNumber: "X", pifNumber: "Y", allotment: String(new mongoose.Types.ObjectId()), endDate: addDay(today, 5) } } });
  const r = await resume({ option: "SAME", salaryIncluded: false });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal((await allot()).campaignState, "HALTED");
  assert.equal((await CampaignHalt.findOne({ allotment: al }).lean() as any).status, "HALTED");
  await Driver.updateOne({ _id: original }, { $set: { "availability.status": "AVAILABLE" }, $unset: { "availability.project": 1 } });
});

test("resume validation: option and salary decision are required", async () => {
  assert.equal((await resume({})).status, 400);
  assert.equal((await resume({ option: "SAME" })).status, 400, "salary decision required");
  assert.equal((await resume({ option: "SAME", salaryIncluded: true })).status, 400, "a reason is needed to include salary");
  assert.equal((await resume({ option: "NEW" })).status, 400, "Change Driver rules: driver and reason");
});

test("resume, same driver, salary excluded: driver back, halted days out of salary days, payments blocked, decision recorded", async () => {
  const r = await resume({ option: "SAME", salaryIncluded: false });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const a = await allot();
  assert.equal(a.campaignState, "ACTIVE");
  assert.equal(String(a.activeDriver), original);
  const h: any = await CampaignHalt.findOne({ allotment: al }).lean();
  assert.deepEqual([h.status, h.resumeDate, h.haltDays, h.resumeOption, h.salaryIncluded], ["RESUMED", today, 2, "SAME", false]);
  const p = await driverPeriod(tv, original, camp());
  assert.ok(p);
  assert.ok(!p!.ranges.some((x) => x.from <= haltDate && x.to >= haltDate), "halted days are not in salary days");
  assert.equal(p!.days, (await import("../src/utils/days.js")).countDays(campFrom, campTo, false) - 2);
  await assert.rejects(assertHaltRules(tv, "DAILY", haltDate, haltDate), /overlaps/);
  await assertHaltRules(tv, "FINAL", campFrom, campTo);
  const ev: any = await AllotmentEvent.findOne({ allotment: al, action: "CAMPAIGN_RESUMED" }).lean();
  assert.deepEqual([ev.details.salary.included, ev.details.salary.days, ev.details.salary.reference], [false, 2, h.reference]);
  assert.equal((await resume({ option: "SAME", salaryIncluded: false })).status, 409, "not halted any more");
});

test("second cycle, same driver, salary included: days stay in salary, other cycle's exclusion unchanged", async () => {
  assert.equal((await halt(addDay(today, -1))).status, 400, "cannot start before the previous resume date");
  assert.equal((await halt(today)).status, 200);
  const r = await resume({ option: "SAME", salaryIncluded: true, salaryReason: "Client agreed to pay the retainer" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const rows: any[] = await CampaignHalt.find({ allotment: al }).sort({ cycle: 1 }).lean();
  assert.deepEqual(rows.map((x) => [x.cycle, x.status, x.haltDays, x.salaryIncluded]), [[1, "RESUMED", 2, false], [2, "RESUMED", 0, true]]);
  const p = await driverPeriod(tv, original, camp());
  assert.equal(p!.days, (await import("../src/utils/days.js")).countDays(campFrom, campTo, false) - 2, "only cycle 1 is excluded");
});

test("third cycle, replacement driver: Change Driver rules, old driver free, new driver holds, days split", async () => {
  const fresh: any = await Driver.findOne({ status: "ACTIVE", "availability.status": "AVAILABLE", _id: { $ne: original } }).lean();
  assert.ok(fresh);
  const { driverUnavailableReason } = await import("../src/services/allotmentDriver.service.js");
  const candidate: any = (await Driver.find({ status: "ACTIVE", "availability.status": "AVAILABLE", _id: { $ne: original } }).lean()).find((d: any) => !driverUnavailableReason(d, new Date()) );
  assert.ok(candidate);
  assert.equal((await halt(today)).status, 200);
  assert.equal((await resume({ option: "NEW", driverId: String(original), reason: "Driver quit" })).status, 400, "the original driver is resumed through Same Driver");
  const r = await resume({ option: "NEW", driverId: String(candidate._id), reason: "Original driver moved to another project", travelAmountDeduction: 100 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const a = await allot();
  assert.equal(String(a.driver), String(candidate._id));
  assert.equal(String(a.activeDriver), String(candidate._id));
  assert.equal(a.campaignState, "ACTIVE");
  const ev: any = await AllotmentEvent.findOne({ allotment: al, action: "DRIVER_CHANGED" }).lean();
  assert.equal(String(ev.details.from.driverId), original, "the previous assignment is preserved");
  assert.equal(ev.details.completedDay, false);
  assert.equal(ev.details.travelAmountDeduction, 100);
  const h: any = await CampaignHalt.findOne({ allotment: al, cycle: 3 }).lean();
  assert.deepEqual([h.status, h.resumeOption, h.salaryIncluded, String(h.resumeDriver.driverId)], ["RESUMED", "NEW", false, String(candidate._id)]);
  const oldP = await driverPeriod(tv, original, camp());
  const newP = await driverPeriod(tv, String(candidate._id), camp());
  assert.ok(oldP!.to! < today && newP!.from === today, "the replacement works from the resume day, the original driver up to the day before");
});

test("timeline is chronological and keeps every event; view reports status and execution days", async () => {
  const c = await campaign();
  assert.equal(c.state, "RESUMED");
  const titles = c.timeline.map((t: any) => t.title);
  assert.equal(titles[0], "Campaign started");
  for (const t of ["Driver released", "Salary excluded for halted days", "Salary included for halted days", "Driver changed"]) assert.ok(titles.includes(t), t);
  assert.equal(titles.filter((t: string) => t.startsWith("Campaign halted")).length, 3);
  assert.equal(titles.filter((t: string) => t.startsWith("Campaign resumed")).length, 3);
  assert.deepEqual([...c.timeline].map((t: any) => t.at), [...c.timeline].map((t: any) => t.at).sort());
  assert.ok(titles.indexOf("Driver released") > titles.findIndex((t: string) => t.startsWith("Campaign halted")), "the halt is listed before the release it caused");
  assert.equal(c.haltedDays, 2);
  assert.equal(c.halts.length, 3);
});

test("a halted vehicle is not auto-released by the schedule", async () => {
  const { Clearance } = await import("../src/models/Clearance.js");
  assert.equal(await Clearance.exists({ allotment: al, deliveryStatus: "DELIVERED" }), null, "after a new-driver resume the vehicle is back in RSA clearance and delivery, as in Change Driver");
  await Clearance.updateOne({ allotment: al }, { $set: { status: "APPROVED", deliveryStatus: "DELIVERED" } }); // re-cleared and delivered
  const hr = await halt(today);
  assert.equal(hr.status, 200, JSON.stringify(hr.body));
  const { releaseDueVehicles } = await import("../src/services/availability.service.js");
  const v: any = await mongoose.connection.db!.collection("vehicles").findOne({ _id: (await allot()).vehicle });
  await mongoose.connection.db!.collection("vehicles").updateOne({ _id: v._id }, { $set: { "availability.nextAvailableAt": "2000-01-01T00:00" } });
  await releaseDueVehicles(new Date());
  assert.equal(((await mongoose.connection.db!.collection("vehicles").findOne({ _id: v._id })) as any).availability.status, "IN_USE");
});
