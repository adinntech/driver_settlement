/* eslint-disable @typescript-eslint/no-explicit-any */
// Historical suspense carry forward: excess, RSA "Carry Forward", partial recovery, rejection, several sources, advance
// attribution and duplicate recovery, under both data entry settings.
process.env.MONGO_URI = "mongodb://127.0.0.1:27017/driver_settlement_test_carry_forward";
process.env.JWT_SECRET = "test-secret";
for (const [r, p] of [["RBP", "p2"], ["RSOM", "p3"], ["RSA", "p4"], ["RSO", "p5"], ["RSOP", "p1"]]) {
  process.env[`${r}_USERNAME`] = r;
  process.env[`${r}_PASSWORD`] = p;
}
process.env.STORAGE_TYPE = "local";

import test, { after, before } from "node:test";
import { authFor, forgetTypes } from "./workspaceToken.js";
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
const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), "ds-carry-test-"));
cfg.storage.localDir = storageDir;
const { default: app } = await import("../src/app.js");
const { connectDB } = await import("../src/db/connect.js");
const { seedUsers } = await import("../src/services/auth.service.js");
const { seedDevData } = await import("../src/seed/devSeed.js");
const { SettlementPayment } = await import("../src/models/SettlementPayment.js");
const { HistoricalSuspense } = await import("../src/models/HistoricalSuspense.js");
const { SuspenseCarryForward } = await import("../src/models/SuspenseCarryForward.js");
const { DriverAdvance } = await import("../src/models/DriverAdvance.js");
const { VehicleAllotment } = await import("../src/models/VehicleAllotment.js");
const { TrackingProject } = await import("../src/models/TrackingProject.js");
const { TrackingVehicle } = await import("../src/models/TrackingVehicle.js");
const { dataEntry } = await import("../src/config/dataEntry.js");

let server: Server;
let base = "";
const tok: Record<string, string> = {};
let vehicles: string[] = [];
let driver = "";

const api = async (role: string, method: string, url: string, body?: unknown) => {
  const res = await fetch(`${base}${url}`, { method, headers: { "Content-Type": "application/json", ...(await authFor(tok[role], url, body)) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
};
const ok = async (role: string, method: string, url: string, body?: unknown) => {
  const r = await api(role, method, url, body);
  assert.ok(r.status < 300, `${method} ${url}: ${r.status} ${r.body.message}`);
  return r.body.data;
};

const campaign = async (from: string, to: string, tv?: string) => {
  const ids = (await TrackingVehicle.find({ _id: { $in: tv ? [tv] : vehicles } }).lean()).map((v: any) => v.project);
  await TrackingProject.collection.updateMany({ _id: { $in: ids } }, { $set: { "details.startDate": from, "details.endDate": to, "details.fromDate": from, "details.toDate": to } });
};

before(async () => {
  await connectDB();
  assert.match(mongoose.connection.name, /_test_/);
  await mongoose.connection.dropDatabase();
  await Promise.all([HistoricalSuspense.init(), SuspenseCarryForward.init()]);
  await seedUsers();
  await seedDevData();
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  for (const [role, password] of [["RBP", "p2"], ["RSOM", "p3"], ["RSA", "p4"], ["RSO", "p5"], ["RSOP", "p1"]]) {
    const r = await fetch(`${base}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role, username: role, password, workspace: "SIGNAGE" }) });
    tok[role] = ((await r.json()) as any).data.token;
  }
  const used = new Set((await SettlementPayment.distinct("trackingVehicle")).map(String));
  const items = (await ok("RBP", "GET", "/settlements/projects?limit=100&kind=final")).items as any[];
  vehicles = items.map((x) => x.trackingVehicle).filter((x: string) => !used.has(x)).slice(0, 6);
  assert.ok(vehicles.length >= 4, `only ${vehicles.length} free project vehicles`);
  // all of them Signage projects; the tests on both workspaces switch some to Roadshow themselves
  await TrackingProject.collection.updateMany({ _id: { $in: (await TrackingVehicle.find({ _id: { $in: vehicles } }).lean()).map((v: any) => v.project) } }, { $set: { projectType: "SIGNAGE" } });
  // one driver on all of them: a driver moves from project to project
  driver = String(((await VehicleAllotment.findOne({ trackingVehicle: vehicles[0] }).lean()) as any).driver);
  await VehicleAllotment.collection.updateMany({ trackingVehicle: { $in: vehicles.map((v) => new mongoose.Types.ObjectId(v)) } }, { $set: { driver: new mongoose.Types.ObjectId(driver) }, $unset: { activeDriver: 1 } });
});
after(async () => {
  server.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  fs.rmSync(storageDir, { recursive: true, force: true });
});

/** A clean slate for the driver. */
const reset = async () => {
  const d = new mongoose.Types.ObjectId(driver);
  for (const m of [SettlementPayment, HistoricalSuspense, SuspenseCarryForward, DriverAdvance]) await m.collection.deleteMany({ driver: d });
  await campaign("2026-01-01", "2026-01-31");
};

let n = 0;
const previous = (tv: string, amount: number) => api("RSA", "POST", `/settlements/projects/${tv}/previous-data`, {
  fromDate: "2026-01-02", toDate: "2026-01-03", paymentDate: "2026-01-04", paymentMode: "CASH", referenceNumber: `CF-${++n}`,
  salaryAdvance: String(amount), dieselEntries: [], expenses: [], submit: true, idempotencyKey: `carry-prev-${n}-${Date.now()}`,
});
const historical = async (tv: string, amount: number) => assert.equal((await previous(tv, amount)).status, 201);
const advance = async (date: string, amount: number) => {
  const on = new Date(`${date}T12:00:00+05:30`);
  return DriverAdvance.create({
    driver, driverNumber: "D", driverName: "D", workingDays: 1, perDaySalary: amount, eligibleAdvanceAmount: amount, calculatedHalfAmount: amount, finalAdvanceAmount: amount,
    roundingUnit: 1, roundingMethod: "NEAREST", submittedBy: "RBP", submittedAt: on, advanceOn: on, idempotencyKey: `adv-${++n}-${Date.now()}`,
  });
};
const context = (tv: string) => ok("RSA", "GET", `/settlements/projects/${tv}`);

/** The final settlement body the form would send: `gross` is one day's salary. */
const finalBody = async (tv: string, gross: number, deduction = 0, from?: any) => {
  const c = from ?? (await context(tv));
  return {
    fixedMileage: "10", openingKm: "0", closingKm: "0", onRoadDays: "1", perDaySalary: String(gross), suspenseAmount: String(c.prefill.suspenseAmount), carriedAvailable: String(c.carried.total), closingAvailable: String(c.closing?.total ?? 0),
    deductions: { vehicleDamage: String(deduction) }, expenses: [], idempotencyKey: `carry-final-${++n}-${Date.now()}`,
  };
};
const final = async (tv: string, gross: number, deduction = 0) => api("RSA", "POST", `/settlements/projects/${tv}/final`, await finalBody(tv, gross, deduction));
const saved = async (tv: string, gross: number, deduction = 0) => {
  const r = await final(tv, gross, deduction);
  assert.equal(r.status, 201, r.body.message);
  return r.body.data;
};
const carriedTotal = async (tv: string) => (await context(tv)).carried.total as number;
const mark = (tv: string, role = "RSA") => api(role, "POST", `/settlements/projects/${tv}/carry-forward`, {});
const doc = async (id: string) => JSON.stringify(await SettlementPayment.findById(id).lean());

async function lifecycle() {
  await reset();
  const [h1, h2, d1, d2, d3] = vehicles;
  const tail = d3 ?? d2;

  // a live project may now go negative, and cannot be carried forward
  await advance("2026-06-01", 1000); // outside every historical campaign window
  assert.equal((await mark(d1)).status, 409);

  // A: an RSA carry forward of 6,000 (a final settlement no longer leaves an excess: its negative net is the closing balance instead)
  await historical(h1, 6000);
  assert.equal((await context(h1)).suspense.total, 6000, "the June advance is not the historical project's");
  const sourceMark = await mark(h1);
  assert.equal(sourceMark.status, 201, sourceMark.body.message);
  const srcId = sourceMark.body.data._id;

  // B: RSA carry forward
  await historical(h2, 4000);
  assert.equal((await mark(h2, "RBP")).status, 403);
  const marked = await mark(h2);
  assert.equal(marked.status, 201, marked.body.message);
  assert.equal(marked.body.data.amount, 4000);
  assert.equal((await mark(h2)).status, 409, "marked once");
  assert.equal((await final(h2, 10000)).status, 409, "no final once marked");
  assert.equal((await previous(h2, 5)).status, 409, "no new money once marked");
  assert.equal((await api("RSA", "POST", `/settlements/projects/${h2}/daily`, { fromDate: "2026-01-05", toDate: "2026-01-05", salaryAdvance: "1", idempotencyKey: `carry-daily-${Date.now()}` })).status >= 400, true);

  // partial recovery: gross 5,000, own 1,000, oldest source first
  assert.equal(await carriedTotal(d1), 10000);
  const stale = { ...(await finalBody(d1, 5000)), carriedAvailable: "0" };
  assert.equal((await api("RSA", "POST", `/settlements/projects/${d1}/final`, stale)).status, 409);
  let first = await saved(d1, 5000);
  assert.deepEqual([first.data.suspenseAmount, first.data.carriedTotal, first.data.netAmount], [1000, 4000, 0]);
  assert.deepEqual(first.data.carriedSuspense.map((c: any) => [c.sourceId, c.amount]), [[srcId, 4000]]);
  assert.equal(await carriedTotal(d2), 6000);

  // rejection releases it; resubmission takes it again
  await ok("RSO", "POST", `/settlements/${first._id}/reject`, { reason: "Wrong days" });
  assert.equal(await carriedTotal(d2), 10000);
  first = await ok("RSA", "POST", `/settlements/${first._id}/resubmit`, await finalBody(d1, 5000));
  assert.equal(first.data.carriedTotal, 4000);
  assert.equal(await carriedTotal(d2), 6000);

  // several sources: 2,000 left of H1, then 1,000 of H2 (own suspense of a live project first)
  const second = await saved(d2, 4000);
  assert.deepEqual(second.data.carriedSuspense.map((c: any) => c.amount), [2000, 1000]);
  const cancel = await api("RSA", "POST", `/settlements/carry-forward/${marked.body.data._id}/cancel`, { reason: "Not needed" });
  assert.equal(cancel.status, 409, "already recovered");
  const history = await ok("RBP", "GET", `/settlements/projects/${h2}/carry-forward`);
  assert.deepEqual([history[0].recovered, history[0].outstanding, history[0].recoveredBy[0].paymentNumber], [1000, 3000, second.paymentNumber]);

  if (tail !== d2) {
    const last = await saved(tail, 20000);
    assert.deepEqual([last.data.carriedTotal, last.data.netAmount], [3000, 16000]);
    assert.equal(await SettlementPayment.countDocuments({ driver, "data.carriedSuspense.0": { $exists: true } }), 3);
  }
}

test("data entry mode: excess, carry forward, partial recovery, rejection, several sources", lifecycle);

test("production mode: the same lifecycle", async () => {
  dataEntry.enabled = false;
  try { await lifecycle(); } finally { dataEntry.enabled = true; }
});

test("zero and fully settled suspense create nothing", async () => {
  await reset();
  const [h1, h2, d1] = vehicles;
  assert.equal((await mark(h1)).status, 409);
  await historical(h2, 400);
  const settled = await saved(h2, 1000);
  assert.deepEqual([settled.data.suspenseAmount, settled.data.suspenseExcess, settled.data.netAmount], [400, undefined, 600]);
  assert.equal((await mark(h2)).status, 409, "a settled project cannot be marked");
  assert.equal(await carriedTotal(d1), 0);
});

test("cancel before any recovery, then a final settlement is allowed again", async () => {
  await reset();
  const [h1, , d1] = vehicles;
  await historical(h1, 300);
  const id = (await mark(h1)).body.data._id;
  assert.equal(await carriedTotal(d1), 300);
  assert.equal((await api("RBP", "POST", `/settlements/carry-forward/${id}/cancel`, { reason: "No" })).status, 403);
  assert.equal((await api("RSA", "POST", `/settlements/carry-forward/${id}/cancel`, { reason: "" })).status, 400);
  const c = await ok("RSA", "POST", `/settlements/carry-forward/${id}/cancel`, { reason: "A final will be made" });
  assert.deepEqual([c.status, c.cancelledBy, c.outstanding], ["CANCELLED", "RSA", 0]);
  assert.equal(await carriedTotal(d1), 0);
  await saved(h1, 1000);
});

test("a cancelled carry forward offers nothing until it is marked again", async () => {
  await reset();
  const [h1, , d1] = vehicles;
  await historical(h1, 400);
  const m = await mark(h1);
  assert.equal(m.status, 201, m.body.message);
  assert.equal(await carriedTotal(d1), 400);
  await ok("RSA", "POST", `/settlements/carry-forward/${m.body.data._id}/cancel`, { reason: "Recheck" });
  assert.equal(await carriedTotal(d1), 0);
  assert.equal((await mark(h1)).status, 201);
  assert.equal(await carriedTotal(d1), 400);
});

test("simultaneous destinations never recover the same amount twice", async () => {
  await reset();
  const [h1, , d1, d2] = vehicles;
  await historical(h1, 1000);
  assert.equal((await mark(h1)).status, 201); // 1,000 waiting
  const bodies = [await finalBody(d1, 800), await finalBody(d2, 800)];
  const results = await Promise.all([d1, d2].map((tv, i) => api("RSA", "POST", `/settlements/projects/${tv}/final`, bodies[i])));
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409], JSON.stringify(results.map((r) => r.body.message)));
  assert.equal(await carriedTotal(vehicles[1]), 200);
});

test("advances belong to one historical source; live projects only lose the attributed ones", async () => {
  await reset();
  const [h1, h2, live] = vehicles;
  await advance("2026-01-10", 500);
  await advance("2026-03-10", 700);
  await historical(h1, 1000);
  await historical(h2, 100);
  assert.equal((await context(h1)).suspense.total, 1500, "only the advance inside the campaign");
  assert.equal((await context(live)).suspense.total, 1200, "live rule unchanged");
  const source = await saved(h1, 5000);
  assert.equal(source.data.advanceIds.length, 1);
  assert.equal((await context(h2)).suspense.total, 100, "already attributed");
  assert.equal((await context(live)).suspense.total, 700);

  // a corrected campaign date does not move a consumed advance
  await campaign("2026-02-01", "2026-02-28");
  assert.equal((await ok("RSA", "GET", `/settlements/${source._id}/edit-context`)).context.suspense.total, 1500);
  assert.equal((await context(live)).suspense.total, 700);
});

test("an advance a final settlement already deducted is not counted by a historical source; a marked one is fixed", async () => {
  await reset();
  const [h1, h2, live] = vehicles;
  await advance("2026-01-10", 500);
  await saved(live, 5000);
  await historical(h1, 100);
  assert.equal((await context(h1)).suspense.total, 100);

  await advance("2026-01-20", 250);
  await historical(h2, 100);
  assert.equal((await mark(h2)).body.data.amount, 350);
  assert.equal((await context(h1)).suspense.total, 100, "attributed to the marked source");
  const m: any = await SuspenseCarryForward.findOne({ trackingVehicle: h2 }).lean();
  assert.deepEqual(m.advances.map((a: any) => a.amount), [250]);
});

test("pending closing balance end to end: save negative, adjust partly, then fully; reload, resubmit and rejection never double-count", async () => {
  await reset();
  const [, , d1, d2, d3] = vehicles;
  assert.ok(d3, "needs three live vehicles");
  // a negative balance is recovered only by a later earning period: d1 < d2 < d3
  for (const [tv, m] of [[d1, "01"], [d2, "02"], [d3, "03"]]) await campaign(`2026-${m}-01`, `2026-${m}-28`, tv);
  const neg = await saved(d1, 500, 1000); // gross 500 - deductions 1,000 = -500 (no blocking error)
  assert.deepEqual([neg.data.netAmount, neg.amount, neg.data.suspenseExcess], [-500, -500, undefined]);
  assert.equal((await context(d2)).closing.total, 500); // positive, from the saved settlement

  // partial adjustment: gross 300 takes 300 of the 500; 200 stays pending
  const part = await saved(d2, 300);
  assert.deepEqual([part.data.previousClosing.total, part.data.previousClosing.remaining, part.data.totalDeduction, part.data.netAmount], [300, 200, 300, 0]);
  assert.equal((await context(d3)).closing.total, 200);

  // repeated save of the same settlement: a retry returns it, a stale form is refused, a reload offers the same amount
  const body = await finalBody(d3, 1000);
  const again = await api("RSA", "POST", `/settlements/projects/${d3}/final`, body);
  assert.equal(again.status, 201, again.body.message);
  const retry = await api("RSA", "POST", `/settlements/projects/${d3}/final`, body);
  assert.equal(retry.body.data._id, again.body.data._id, "the same submission key returns the saved settlement");
  const full = again.body.data;
  assert.deepEqual([full.data.previousClosing.total, full.data.previousClosing.remaining, full.data.netAmount], [200, 0, 800]); // full adjustment
  assert.equal((await context(d3)).closing.total, 0);

  // rejecting the middle settlement releases its 300, and resubmitting takes the same 300 again, never twice
  await ok("RSO", "POST", `/settlements/${part._id}/reject`, { reason: "Wrong days" });
  assert.equal((await context(d2)).closing.total, 300);
  const re = await ok("RSA", "POST", `/settlements/${part._id}/resubmit`, await finalBody(d2, 300));
  assert.deepEqual([re.data.previousClosing.total, re.data.netAmount], [300, 0]);
  assert.equal(await SettlementPayment.countDocuments({ driver, "data.previousClosing.sources.0": { $exists: true } }), 2);
});

test("a negative balance of a later period is never deducted from an earlier settlement, even one saved afterwards", async () => {
  await reset();
  const [, , early, late, future] = vehicles;
  await campaign("2026-12-04", "2026-12-06", early);
  await campaign("2026-12-08", "2026-12-12", late);
  await campaign("2026-12-14", "2026-12-18", future);
  const neg = await saved(late, 500, 635); // -135, saved first
  assert.equal(neg.data.netAmount, -135);
  assert.equal((await context(early)).closing.total, 0);
  const earlier = await saved(early, 541); // saved afterwards: untouched
  assert.deepEqual([earlier.data.previousClosing, earlier.amount], [undefined, 541]);
  const next = await context(future);
  assert.deepEqual([next.closing.total, next.closing.sources[0].reference], [135, neg.paymentNumber]);
  assert.equal((await saved(future, 1000)).data.previousClosing.total, 135);
});

const setWorkspace = async (tv: string, projectType: "SIGNAGE" | "ROADSHOW") => {
  const v: any = await TrackingVehicle.findById(tv).lean();
  await TrackingProject.collection.updateOne({ _id: v.project }, { $set: { projectType } });
  await VehicleAllotment.collection.updateMany({ trackingVehicle: v._id }, { $set: { projectType } });
  forgetTypes();
};

test("both workspaces share one ledger: carry forward, closing balance and advances are never deducted twice", async () => {
  await reset();
  const [h1, signage, roadshow, next] = vehicles;
  await setWorkspace(roadshow, "ROADSHOW");
  try {
    // carry forward marked in Signage: offered in both, recovered once even by simultaneous settlements
    await historical(h1, 6000);
    await mark(h1);
    const offered = (await context(roadshow)).carried;
    assert.deepEqual([offered.total, offered.sources[0].workspace, await carriedTotal(signage)], [6000, "SIGNAGE", 6000]);
    const bodies = [await finalBody(signage, 4000), await finalBody(roadshow, 4000)];
    const results = await Promise.all([signage, roadshow].map((tv, i) => api("RSA", "POST", `/settlements/projects/${tv}/final`, bodies[i])));
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409], results.map((r) => r.body.message).join(" | "));
    const late = results[0].status === 201 ? roadshow : signage;
    assert.equal(await carriedTotal(late), 2000);
    assert.equal((await saved(late, 4000)).data.carriedTotal, 2000);
    assert.equal(await carriedTotal(next), 0);

    // a negative Signage settlement is owed in Roadshow too, and once taken there it is settled everywhere
    await reset();
    await campaign("2026-02-01", "2026-02-28", roadshow);
    const owing = await saved(signage, 1000, 1500);
    assert.equal(owing.data.closingBalance, -500);
    const closing = (await context(roadshow)).closing;
    assert.deepEqual([closing.total, closing.sources[0].reference, closing.sources[0].workspace], [500, owing.paymentNumber, "SIGNAGE"]);
    const taken = await saved(roadshow, 2000);
    assert.deepEqual([taken.data.previousClosing.total, taken.data.netAmount], [500, 1500]);
    assert.equal((await context(next)).closing?.total ?? 0, 0);

    // an advance deducted by the Signage settlement is not deducted again in Roadshow; rejecting that settlement releases it
    await reset();
    await advance("2026-01-10", 1000);
    assert.equal((await context(roadshow)).suspense.total, 1000);
    const first = await saved(signage, 5000);
    assert.equal(first.data.suspenseAmount, 1000);
    assert.equal((await context(roadshow)).suspense.total, 0);
    await ok("RSO", "POST", `/settlements/${first._id}/reject`, { reason: "Wrong days" });
    assert.equal((await context(roadshow)).suspense.total, 1000);
    assert.equal((await saved(roadshow, 5000)).data.suspenseAmount, 1000);
    // the rejected one, corrected later, no longer finds it
    const again = await ok("RSA", "POST", `/settlements/${first._id}/resubmit`, await finalBody(signage, 5000));
    assert.equal(again.data.suspenseAmount, 0);
  } finally {
    await setWorkspace(roadshow, "SIGNAGE");
  }
});
