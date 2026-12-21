/* eslint-disable @typescript-eslint/no-explicit-any */
// Workspaces: one login for both, separate projects and workflows, shared vehicles, drivers and payments. Plain logins only. Own test database.
process.env.MONGO_URI = "mongodb://127.0.0.1:27017/driver_settlement_test_workspace";
process.env.JWT_SECRET = "test-secret";
for (const [r, p] of [["RSOP", "p1"], ["RBP", "p2"], ["RSOM", "p3"], ["RSA", "p4"], ["RSO", "p5"]]) {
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
import jwt from "jsonwebtoken";

const { config: cfg } = await import("../src/config/index.js");
cfg.mongoUri = process.env.MONGO_URI!;
cfg.env = "test";
const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), "ds-workspace-test-"));
cfg.storage.localDir = storageDir;
const { default: app } = await import("../src/app.js");
const { connectDB } = await import("../src/db/connect.js");
const { seedUsers } = await import("../src/services/auth.service.js");
const { seedDevData } = await import("../src/seed/devSeed.js");
const { TrackingProject } = await import("../src/models/TrackingProject.js");

const { TrackingVehicle } = await import("../src/models/TrackingVehicle.js");
const { AllotmentEvent, VehicleAllotment } = await import("../src/models/VehicleAllotment.js");
const { SettlementPayment } = await import("../src/models/SettlementPayment.js");
const { DriverAdvance } = await import("../src/models/DriverAdvance.js");
const { Notification } = await import("../src/models/Approval.js");
const { Vehicle } = await import("../src/models/Vehicle.js");
const { Driver } = await import("../src/models/Driver.js");
const { User } = await import("../src/models/User.js");
const { runInWorkspace } = await import("../src/utils/workspace.js");
const { pendingDriverChange } = await import("../src/services/driverChangeDeduction.js");
const { openClosingSources } = await import("../src/services/closingBalance.js");

type Ws = "ROADSHOW" | "SIGNAGE";
const WS: Ws[] = ["ROADSHOW", "SIGNAGE"];
const other = (ws: Ws): Ws => (ws === "SIGNAGE" ? "ROADSHOW" : "SIGNAGE");
const PASSWORDS: [string, string][] = [["RSOP", "p1"], ["RBP", "p2"], ["RSOM", "p3"], ["RSA", "p4"], ["RSO", "p5"]];
const ROLES = PASSWORDS.map(([r]) => r);

let server: Server;
let base = "";
const tok: Record<string, string> = {};
const send = async (token: string | undefined, method: string, url: string, body?: unknown) => {
  const form = body instanceof FormData;
  const res = await fetch(`${base}${url}`, {
    method, headers: { ...(form ? {} : { "Content-Type": "application/json" }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : form ? body : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
};
const api = (ws: Ws, role: string, method: string, url: string, body?: unknown) => send(tok[ws + role], method, url, body);
const login = (role: string, password: string, workspace?: unknown) => send(undefined, "POST", "/auth/login", { role, username: role, password, workspace });

before(async () => {
  await connectDB();
  assert.match(mongoose.connection.name, /_test_/);
  await mongoose.connection.dropDatabase();
  await seedUsers();
  await seedDevData();
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  for (const ws of WS) for (const [role, password] of PASSWORDS) tok[ws + role] = (await login(role, password, ws)).body.data.token;
});
after(async () => {
  server.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  fs.rmSync(storageDir, { recursive: true, force: true });
});

test("login: a workspace is required, one password serves both, and the session keeps the chosen one", async () => {
  for (const bad of [undefined, "", "OTHER"]) assert.equal((await login("RBP", "p2", bad)).status, 400, String(bad));
  assert.equal((await login("RBP", "wrong", "ROADSHOW")).status, 401);
  for (const ws of WS) {
    assert.equal((await login("RBP", "p2", ws)).body.data.user.workspace, ws);
    assert.equal((await api(ws, "RBP", "GET", "/auth/me")).body.data.workspace, ws);
  }
  assert.equal(await User.countDocuments({ username: "RBP" }), 1);
});

test("a token without a workspace, or with a changed one, is refused", async () => {
  const payload = jwt.decode(tok.SIGNAGERBP) as jwt.JwtPayload;
  const { workspace, ...old } = payload;
  assert.equal(workspace, "SIGNAGE");
  assert.equal((await send(jwt.sign(old, "test-secret"), "GET", "/vehicles")).status, 401);
  const [h, , sig] = tok.SIGNAGERBP.split(".");
  const forged = [h, Buffer.from(JSON.stringify({ ...payload, workspace: "ROADSHOW" })).toString("base64url"), sig].join(".");
  assert.equal((await send(forged, "GET", "/vehicles")).status, 401);
});

const day = (n: number) => new Date(Date.now() + 5.5 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const details = (type: Ws) => type === "ROADSHOW"
  ? { projectCode: "71000001", billingName: "Workspace Co", stateCode: "33", numberOfVans: 1, vehicleTypes: [{ code: "CENTRE_NO_ROOF", quantity: 1 }], startDate: day(0), endDate: day(1), reportingDate: day(0), sundayHalt: "NO", reportingLocations: ["Madurai"] }
  : { projectCode: "71000002", date: day(-3), client: "Workspace Co", location: "RAMNAD", numberOfVehicles: 1, vehicleTypes: [{ code: "CENTRE_NO_ROOF", quantity: 1 }], fromDate: day(-2), toDate: day(3) };

test("a project can be created only in its own workspace; roles keep their limits in both", async () => {
  const before = await TrackingProject.countDocuments();
  const when = { eventDate: day(0), eventTime: "00:01" };
  for (const ws of WS) {
    assert.equal((await api(ws, "RSOP", "POST", "/tracking", { projectType: other(ws), details: details(other(ws)), ...when })).status, 403, ws);
    assert.equal((await api(ws, "RSOP", "POST", "/tracking", { projectType: ws, details: {}, ...when })).status, 400, ws); // allowed, but nothing filled in
    assert.equal((await api(ws, "RSOP", "GET", "/vehicles")).status, 403);
    assert.equal((await api(ws, "RSA", "POST", "/tracking", { projectType: ws, details: {} })).status, 403);
  }
  assert.equal(await TrackingProject.countDocuments(), before);
  for (const ws of WS) {
    const r = await api(ws, "RSOP", "POST", "/tracking", { projectType: ws, details: details(ws), ...when });
    assert.equal(r.status, 201, r.body.message);
    assert.equal((await api(other(ws), "RSOP", "GET", `/tracking/${r.body.data._id}`)).status, 404);
  }
});

test("records of the other workspace are not found by id, for any role, read or write", async () => {
  for (const ws of WS) {
    const foreign: any[] = await TrackingProject.find({ projectType: other(ws) }).lean();
    const pid = { $in: foreign.map((p) => p._id) };
    const tv: any = await TrackingVehicle.findOne({ project: pid, _id: { $nin: await SettlementPayment.distinct("trackingVehicle") } }).lean(); // no payments yet
    const al: any = await VehicleAllotment.findOne({ project: pid }).lean();
    const pays: any[] = await SettlementPayment.find({ project: pid }).lean();
    const db = mongoose.connection.db!;
    const [budget, clearance] = await Promise.all(["budgets", "clearances"].map((c) => db.collection(c).findOne({ project: pid })));
    assert.ok(tv && al && pays.length && budget && clearance, `${other(ws)} fixtures`);
    const urls = [
      `/tracking/${foreign[0]._id}`, `/budgets/vehicle/${tv._id}`, `/budgets/${budget._id}/events`, `/budgets/${budget._id}/versions`, `/approvals/${budget._id}`,
      `/vehicle-allotments/${al._id}`, `/rsa-clearances/${clearance._id}`, `/on-road-vehicles/${clearance._id}`, `/rsa/projects/${tv._id}`, `/rsa/projects/${tv._id}/payments`,
      `/rsa/projects/${tv._id}/budget`, `/rsa/projects/${tv._id}/driver`, `/settlements/projects/${tv._id}`, `/settlements/projects/${tv._id}/previous-data`, `/settlements/projects/${tv._id}/carry-forward`,
      `/settlements/projects/${tv._id}/budget`, `/settlements/projects/${tv._id}/driver`, `/settlements/projects/${tv._id}/payments-pdf`,
    ];
    for (const url of urls) {
      const seen = new Set<number>();
      for (const role of ROLES) seen.add((await api(ws, role, "GET", url)).status);
      assert.ok(![...seen].some((s) => s < 400 || s >= 500), `${ws} GET ${url}: ${[...seen]}`);
      assert.ok(seen.has(404) || seen.has(400) || seen.has(409), `${ws} GET ${url} reached its handler: ${[...seen]}`);
    }
    const count = await TrackingProject.countDocuments();
    const writes: [string, string, string, unknown][] = [
      ["RSOP", "DELETE", `/tracking/${foreign[0]._id}`, {}], ["RSOM", "POST", `/approvals/${budget._id}/approve`, {}], ["RBP", "POST", `/budgets/${budget._id}/submit`, {}],
      ["RBP", "POST", `/vehicle-allotments/${al._id}/release`, { reason: "x" }], ["RSA", "POST", `/rsa-clearances/${clearance._id}/approve`, {}], ["RBP", "POST", `/on-road-vehicles/${clearance._id}/deliver`, {}],
      ["RSA", "POST", `/settlements/projects/${tv._id}/daily`, {}], ["RSA", "POST", `/settlements/projects/${pays[0].trackingVehicle}/daily`, {}], ["RSA", "POST", `/settlements/projects/${pays[0].trackingVehicle}/final`, {}],
    ];
    const statuses = pays.map((p) => p.status);
    for (const [role, method, url, body] of writes) {
      const r = await api(ws, role, method, url, body);
      assert.ok(r.status >= 400 && r.status < 500, `${ws} ${role} ${method} ${url}: ${r.status}`);
    }
    assert.equal(await TrackingProject.countDocuments(), count);
    assert.deepEqual((await SettlementPayment.find({ project: pid }).lean() as any[]).map((p) => p.status), statuses);
    assert.equal((await VehicleAllotment.findById(al._id).lean() as any).status, al.status);
  }
});

test("payments are shared: a payment opens and is handled from either workspace, by the same roles, and stays with its project", async () => {
  for (const ws of WS) {
    const pays: any[] = await SettlementPayment.find({ projectType: other(ws) }).lean();
    for (const p of [pays.find((x) => x.category === "FINAL"), pays.find((x) => x.category === "DAILY")].filter(Boolean)) {
      const mine = await api(ws, "RSA", "GET", `/settlements/${p._id}`);
      assert.equal(mine.status, 200, mine.body.message);
      assert.equal(mine.body.data.projectType, other(ws));
      assert.deepEqual(mine.body.data, (await api(other(ws), "RSA", "GET", `/settlements/${p._id}`)).body.data);
      assert.equal((await api(ws, "RSOP", "GET", `/settlements/${p._id}`)).status, 403);
      const context = await api(ws, "RSA", "GET", `/settlements/projects/${p.trackingVehicle}?driver=${p.driver}`);
      assert.equal(context.status, (await api(other(ws), "RSA", "GET", `/settlements/projects/${p.trackingVehicle}?driver=${p.driver}`)).status, context.body.message);
    }
    const pending = pays.find((x) => x.status === "PENDING" && x.category === "DAILY");
    if (!pending) continue;
    for (const role of ["RBP", "RSA", "RSO"]) assert.equal((await api(ws, role, "POST", `/settlements/${pending._id}/approve`, { eventDate: day(0), eventTime: "00:01" })).status, 403, role);
    const r = await api(ws, "RSOM", "POST", `/settlements/${pending._id}/approve`, { eventDate: day(0), eventTime: "00:01" });
    assert.equal(r.status, 200, r.body.message);
    const notes: any[] = await Notification.find({ type: "PAYMENT_APPROVED", "meta.payment": String(pending._id) }).lean();
    assert.ok(notes.length && notes.every((x) => x.workspace === other(ws)), "raised in the workspace of the project");
  }
});

const heldBy = (Model: any, ws: Ws) => Model.findOne({ "availability.status": "IN_USE", "availability.project.projectType": ws, "availability.project.pifNumber": { $type: "string" } }).lean();

test("vehicles and drivers are shared; the other workspace's project is only named as such", async () => {
  for (const ws of WS) for (const [path, Model] of [["/vehicles", Vehicle], ["/drivers", Driver]] as const) {
    const saved = await heldBy(Model, other(ws));
    assert.ok(saved, `${path} held by ${other(ws)}`);
    const secret = saved.availability.project;
    const label = other(ws) === "SIGNAGE" ? "Signage workspace" : "Roadshow workspace";
    for (const url of [`${path}/${saved._id}`, `${path}/${saved._id}/history`, `${path}?limit=100`]) {
      const r = await api(ws, "RBP", "GET", url);
      assert.equal(r.status, 200, url);
      const text = JSON.stringify(r.body.data);
      for (const v of [secret.pifNumber, String(secret.trackingProject)]) assert.ok(!text.includes(v), `${ws} ${url} shows ${v}`);
    }
    const seen = (await api(ws, "RBP", "GET", `${path}/${saved._id}`)).body.data;
    const doc = seen.vehicle ?? seen.driver ?? seen;
    assert.deepEqual([doc.availability.status, doc.availability.project.projectName, doc.availability.project.projectType], ["IN_USE", label, other(ws)]);
    assert.equal((await api(ws, "RBP", "GET", `${path}?limit=100&q=${encodeURIComponent(secret.pifNumber)}`)).body.data.total, 0); // not findable by it either
    assert.ok(JSON.stringify((await api(other(ws), "RBP", "GET", `${path}/${saved._id}`)).body.data).includes(secret.pifNumber)); // its own workspace sees it
  }
});

test("a vehicle or driver held by the other workspace cannot be released here, and the saved allocation stays", async () => {
  for (const ws of WS) for (const [path, Model] of [["/vehicles", Vehicle], ["/drivers", Driver]] as const) {
    const saved = await heldBy(Model, other(ws));
    const seen = (await api(ws, "RBP", "GET", `${path}/${saved._id}`)).body.data;
    const { availability, ...doc } = seen.vehicle ?? seen.driver ?? seen;
    const free = await api(ws, path === "/drivers" ? "RSA" : "RBP", "PUT", `${path}/${saved._id}`, { ...doc, availability: { status: "AVAILABLE" } });
    assert.ok([400, 409].includes(free.status), `${path} ${free.status} ${free.body.message}`);
    // the form sends the hidden allocation back as it came
    const same = await api(ws, path === "/drivers" ? "RSA" : "RBP", "PUT", `${path}/${saved._id}`, { ...doc, availability });
    assert.ok(same.status === 200 || same.status === 400, `${path} ${same.status} ${same.body.message}`);
    assert.deepEqual((await Model.findById(saved._id).lean() as any).availability, saved.availability);
  }
});

test("notifications stay in the workspace they were raised in; driver advances are common to both", async () => {
  await Notification.deleteMany({});
  const rbp: any = await User.findOne({ username: "RBP" }).lean();
  const note = (message: string, workspace?: Ws) => ({ recipient: rbp._id, type: "BUDGET_APPROVED", message, ...(workspace ? { workspace } : {}) });
  await mongoose.connection.db!.collection("notifications").insertMany([note("r", "ROADSHOW"), note("s", "SIGNAGE"), note("old")].map((n, i) => ({ ...n, dedupeKey: `ws-${i}`, createdAt: new Date() })));
  const messages = async (ws: Ws) => JSON.stringify((await api(ws, "RBP", "GET", "/notifications")).body.data);
  assert.ok(/"r"/.test(await messages("ROADSHOW")) && !/"s"|"old"/.test(await messages("ROADSHOW")));
  assert.ok(/"s"/.test(await messages("SIGNAGE")) && /"old"/.test(await messages("SIGNAGE")) && !/"r"/.test(await messages("SIGNAGE")));

  const driver: any = await Driver.findOne().lean();
  await DriverAdvance.collection.insertMany([{ workspace: "ROADSHOW" }, { workspace: "SIGNAGE" }, {}].map((x, i) => ({ ...x, driver: driver._id, idempotencyKey: `ws-${i}`, advanceNumber: `WS-${i}`, createdAt: new Date() })) as any[]);
  const keys = (ws: Ws) => runInWorkspace(ws, async () => (await DriverAdvance.find({ idempotencyKey: /^ws-/ }).lean() as any[]).map((a) => a.idempotencyKey).sort());
  assert.deepEqual([await keys("ROADSHOW"), await keys("SIGNAGE")], [["ws-0", "ws-1", "ws-2"], ["ws-0", "ws-1", "ws-2"]]);
});

test("a driver's pending closing balance and change deductions follow the driver into either workspace, once", async () => {
  for (const ws of WS) {
    const p: any = await TrackingProject.findOne({ projectType: ws }).lean();
    const driver = new mongoose.Types.ObjectId();
    await SettlementPayment.collection.insertOne({ driver, project: p._id, projectType: ws, category: "FINAL", status: "APPROVED", amount: -500, paymentNumber: `WS-${ws}`, idempotencyKey: `ws-${ws}`, createdAt: new Date() } as any);
    const total = async (w: Ws) => runInWorkspace(w, async () => (await openClosingSources(String(driver))).total);
    assert.deepEqual([await total(ws), await total(other(ws))], [500, 500]);
    assert.equal((await openClosingSources(String(driver))).sources[0].workspace, ws);
    // the same for a Travel Amount Deduction of a driver change
    const al: any = await VehicleAllotment.findOne({ project: { $in: (await TrackingProject.find({ projectType: ws }).lean() as any[]).map((x) => x._id) } }).lean();
    await AllotmentEvent.create({ allotment: al._id, action: "DRIVER_CHANGED", username: "RBP", details: { from: { driverId: String(driver) }, travelAmountDeduction: 90 } });
    const owed = async (w: Ws) => runInWorkspace(w, async () => (await pendingDriverChange(String(driver))).amount);
    assert.deepEqual([await owed(ws), await owed(other(ws))], [90, 90]);
    // taken by a settlement in the other workspace: nothing is left in either
    await SettlementPayment.collection.insertOne({
      driver, project: (await TrackingProject.findOne({ projectType: other(ws) }).lean() as any)._id, projectType: other(ws), category: "FINAL", status: "PENDING", amount: 0, paymentNumber: `WT-${ws}`, idempotencyKey: `wt-${ws}`, createdAt: new Date(),
      data: { driverChangeEvents: [String((await AllotmentEvent.findOne({ "details.from.driverId": String(driver) }).lean() as any)._id)], previousClosing: { total: 500, sources: [{ sourceId: String((await SettlementPayment.findOne({ driver }).lean() as any)._id), amount: 500 }] } },
    } as any);
    assert.deepEqual([await total(ws), await total(other(ws)), await owed(ws), await owed(other(ws))], [0, 0, 0, 0]);
  }
});

test("an uploaded file keeps the request in its workspace; outside a request nothing is filtered", async () => {
  const foreign: any = await TrackingProject.findOne({ projectType: "ROADSHOW" }).lean();
  const clearance = await mongoose.connection.db!.collection("clearances").findOne({ project: foreign._id }) ?? await mongoose.connection.db!.collection("clearances").findOne({ project: { $in: (await TrackingProject.find({ projectType: "ROADSHOW" }).lean() as any[]).map((p) => p._id) } });
  const form = new FormData();
  form.append("file", new Blob([Buffer.from("89504e470d0a1a0a", "hex")], { type: "image/png" }), "x.png");
  const r = await api("SIGNAGE", "RBP", "POST", `/on-road-vehicles/${clearance!._id}/photos/speedometer`, form);
  assert.equal(r.status, 404, r.body.message);
  assert.equal(new Set((await TrackingProject.find().lean() as any[]).map((p) => p.projectType)).size, 2);
});
