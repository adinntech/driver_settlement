/* eslint-disable @typescript-eslint/no-explicit-any */
process.env.MONGO_URI = "mongodb://127.0.0.1:27017/driver_settlement_test_utr";
process.env.JWT_SECRET = "test-secret";
for (const [r, p] of [["RSOP", "p1"], ["RBP", "p2"], ["RSOM", "p3"], ["RSA", "p4"], ["RSO", "p5"]]) {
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
import "./dataEntryUser.js"; // fills the business dates a form requires

const { dataEntry } = await import("../src/config/dataEntry.js");
const { config: cfg } = await import("../src/config/index.js");
cfg.mongoUri = process.env.MONGO_URI!;
cfg.env = "test";
const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), "ds-utr-test-"));
cfg.storage.localDir = storageDir;
const { default: app } = await import("../src/app.js");
const { connectDB } = await import("../src/db/connect.js");
const { seedUsers } = await import("../src/services/auth.service.js");
const { seedDevData } = await import("../src/seed/devSeed.js");
const { SettlementPayment } = await import("../src/models/SettlementPayment.js");

let server: Server;
let base = "";
const tok: Record<string, string> = {};
const pw: Record<string, string> = { RSOP: "p1", RBP: "p2", RSOM: "p3", RSA: "p4", RSO: "p5" };
const free: string[] = [];
const wasDataEntry = dataEntry.enabled;

async function api(role: string, method: string, url: string, body?: unknown) {
  const res = await fetch(`${base}${url}`, { method, headers: { "Content-Type": "application/json", ...(await authFor(tok[role], url, body)) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
}
const key = () => `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
const context = async (tv: string) => (await api("RBP", "GET", `/settlements/projects/${tv}`)).body.data;

async function daily(tv: string) {
  const c = await context(tv);
  const r = await api("RBP", "POST", `/settlements/projects/${tv}/daily`, { fromDate: c.campaign.fromDate, toDate: c.campaign.fromDate, foodAmount: "100", idempotencyKey: key() });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.data._id as string;
}
async function final(tv: string) {
  const c = await context(tv);
  return api("RBP", "POST", `/settlements/projects/${tv}/final`, {
    fixedMileage: "8", onRoadDays: "1", perDaySalary: "9000", suspenseAmount: String(c.prefill.suspenseAmount), driverChangeAmount: c.prefill.driverChangeAmount,
    deductions: { previousSalary: String(c.prefill.driverChangeAmount ?? 0) }, idempotencyKey: key(),
  });
}
const addRef = (id: string, reference: unknown, role = "RSA") => api(role, "POST", `/settlements/${id}/reference`, { reference });
/** RSOM approves and RSA records the payment, which stores the UTR on the completion. */
async function complete(id: string, referenceNumber: string, approver = "RSOM") {
  assert.equal((await api(approver, "POST", `/settlements/${id}/approve`, {})).status, 200);
  const today = new Date(Date.now() + 19_800_000).toISOString().slice(0, 10);
  const r = await api("RSA", "POST", `/settlements/${id}/complete`, { referenceNumber, paymentDate: today, paymentMode: "EPAYMENT", bankName: "SBI" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}

before(async () => {
  await connectDB();
  assert.match(mongoose.connection.name, /_test_/);
  await mongoose.connection.dropDatabase();
  await seedUsers();
  await seedDevData();
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  for (const role of Object.keys(pw)) {
    const r = await fetch(`${base}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role, username: role, password: pw[role], workspace: "SIGNAGE" }) });
    tok[role] = ((await r.json()) as any).data.token;
  }
  const used = new Set((await SettlementPayment.distinct("trackingVehicle")).map(String));
  const items = (await api("RBP", "GET", "/settlements/projects?limit=100&kind=final")).body.data.items;
  for (const x of items) if (!used.has(x.trackingVehicle) && !(await context(x.trackingVehicle)).prefill.suspenseAmount) free.push(x.trackingVehicle);
  assert.ok(free.length >= 3, `three project vehicles without payments, found ${free.length}`);
});
after(async () => {
  dataEntry.enabled = wasDataEntry;
  server.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  fs.rmSync(storageDir, { recursive: true, force: true });
});

for (const [index, mode] of [[0, true], [1, false]] as const) {
  test(`final settlement needs every daily payment's UTR (data entry mode ${mode ? "on" : "off"})`, async () => {
    dataEntry.enabled = mode;
    const tv = free[index];
    const paid = await daily(tv); // saved without a reference
    const added = await daily(tv);
    const rejected = await daily(tv);
    assert.equal((await api("RSOM", "POST", `/settlements/${rejected}/reject`, { reason: "Wrong bill" })).status, 200);

    const rows = (await context(tv)).dailyReferences;
    assert.deepEqual(rows.map((x: any) => [x._id, x.reference]), [[paid, null], [added, null]], "visible in history; rejected is not counted");
    assert.ok((await api("RBP", "GET", "/settlements?scope=all&category=DAILY&limit=100")).body.data.items.some((x: any) => x._id === paid));

    await complete(paid, `UTR-${tv}`);
    const blocked = await final(tv); // direct API call, one still missing
    assert.equal(blocked.status, 409, JSON.stringify(blocked.body));
    assert.match(blocked.body.message, /^1 daily payment\(s\)/);

    for (const role of ["RBP", "RSOM", "RSO", "RSOP"]) assert.equal((await addRef(added, "REF-1", role)).status, 403, role);
    assert.equal((await addRef(added, "  ")).status, 400);
    // data entry mode allows repeated references; production mode does not
    if (!mode) assert.equal((await addRef(added, `UTR-${tv}`)).status, 409, "another payment's reference");
    assert.equal((await addRef(paid, "NEW-1")).status, 409, "an existing reference is not overwritten");
    assert.equal((await addRef(rejected, "REF-R")).status, 409);
    assert.equal((await addRef(added, `PR-${tv}`)).status, 200);

    const saved = await final(tv);
    assert.equal(saved.status, 201, JSON.stringify(saved.body));
    assert.equal((await SettlementPayment.countDocuments({ trackingVehicle: tv, category: "FINAL" })), 1);
  });
}

test("another vehicle's missing reference does not block; a completed settlement is never changed", async () => {
  dataEntry.enabled = true;
  const [done, other] = [free[0], free[2]];
  await daily(other); // left without a reference
  const f: any = await SettlementPayment.findOne({ trackingVehicle: done, category: "FINAL" }).lean();
  await complete(String(f._id), "UTR-FINAL-1", "RSO");
  const stored = await SettlementPayment.findById(f._id).lean();

  // a daily payment from before the rule, with no reference at all
  await SettlementPayment.collection.updateOne({ trackingVehicle: f.trackingVehicle, category: "DAILY", paymentReference: { $exists: true } }, { $unset: { paymentReference: "" } });
  const legacy = (await context(done)).dailyReferences.find((x: any) => !x.reference);
  assert.equal((await addRef(legacy._id, "LATE-1")).status, 200);
  assert.deepEqual(await SettlementPayment.findById(f._id).lean(), stored);

  const second = (await context(free[1])).dailyReferences;
  assert.ok(second.every((x: any) => x.reference), "the unrelated vehicle's blank is not listed here");
  const blocked = await final(other);
  assert.equal(blocked.status, 409);
  assert.match(blocked.body.message, /no UTR/);
});
