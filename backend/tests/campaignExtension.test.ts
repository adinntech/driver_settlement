/* eslint-disable @typescript-eslint/no-explicit-any */
// Expiring Campaigns: Complete, Campaign Extend (Roadshow), Vehicle Delay (both), budget approval, new end date everywhere, release and reopen.
process.env.MONGO_URI = "mongodb://127.0.0.1:27017/driver_settlement_test_campaign_extension";
process.env.JWT_SECRET = "test-secret";
const PASS: Record<string, string> = { RSOP: "p1", RBP: "p2", RSOM: "p3", RSA: "p4", RSO: "p5" };
for (const [r, p] of Object.entries(PASS)) { process.env[`${r}_USERNAME`] = r; process.env[`${r}_PASSWORD`] = p; }
process.env.STORAGE_TYPE = "local";

import test, { after, before } from "node:test";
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
const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), "ds-extension-test-"));
cfg.storage.localDir = storageDir;
const { default: app } = await import("../src/app.js");
const { connectDB } = await import("../src/db/connect.js");
const { seedUsers } = await import("../src/services/auth.service.js");
const { seedDevData } = await import("../src/seed/devSeed.js");
const { autoCompleteAt, withExtension } = await import("../src/utils/campaignEnd.js");
const { CampaignExtension, BdContact } = await import("../src/models/CampaignExtension.js");
const { importBd } = await import("../src/services/bdContact.service.js");
const { runAvailabilityJob, runDriverAvailabilityJob } = await import("../src/jobs/availabilityScheduler.js");
const { runInWorkspace } = await import("../src/utils/workspace.js");
const { confirmCompletion, listExpiring } = await import("../src/services/campaignExtension.service.js");

let server: Server;
let base = "";
const tok: Record<string, string> = {};
const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const add = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const ist = (d: string, t: string) => new Date(`${d}T${t}:00+05:30`);
const END = add(today, 3);
const col = (n: string) => mongoose.connection.db!.collection(n);
interface Live { ws: string; tv: string; al: any; vehicle: unknown; driver: unknown; project: any }
const live: Record<string, Live[]> = { ROADSHOW: [], SIGNAGE: [] };

async function api(ws: string, role: string, method: string, url: string, body?: unknown) {
  const res = await fetch(`${base}${url}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok[`${ws}:${role}`]}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
}
const ok = (r: { status: number; body: any }) => { assert.ok(r.status < 300, JSON.stringify(r.body)); return r.body.data; };
async function upload(ws: string, url: string, name: string, type: string, bytes: number) {
  const fd = new FormData();
  const buf = Buffer.alloc(bytes, 32);
  buf.write(type === "application/pdf" ? "%PDF-1.4\n" : "");
  fd.append("file", new Blob([buf], { type }), name);
  const res = await fetch(`${base}${url}`, { method: "POST", headers: { Authorization: `Bearer ${tok[`${ws}:RBP`]}` }, body: fd });
  return { status: res.status, body: (await res.json()) as any };
}
/** The saved budget of a vehicle, as the form sends it back, with changes. */
async function budgetBody(tv: string, change: object) {
  const b: any = await col("budgets").findOne({ vehicle: new mongoose.Types.ObjectId(tv) });
  const { computed: _c, schemaVersion: _s, ...data } = b.data; // eslint-disable-line @typescript-eslint/no-unused-vars
  return { id: String(b._id), b, body: { ...data, baseVersion: b.currentVersion, ...change } };
}
const allotment = (x: Live) => col("vehicleallotments").findOne({ _id: x.al._id }) as Promise<any>;
const vehicle = (x: Live) => col("vehicles").findOne({ _id: x.vehicle as any }) as Promise<any>;
const driver = (x: Live) => col("drivers").findOne({ _id: x.driver as any }) as Promise<any>;
const row = async (x: Live) => ok(await api(x.ws, "RBP", "GET", "/campaign-extensions/expiring")).items.find((i: any) => i.trackingVehicle === x.tv);

before(async () => {
  await connectDB();
  assert.match(mongoose.connection.name, /_test_/);
  await mongoose.connection.dropDatabase();
  await seedUsers();
  await seedDevData();
  await Promise.all([CampaignExtension.syncIndexes(), BdContact.syncIndexes()]);
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  for (const ws of ["SIGNAGE", "ROADSHOW"])
    for (const [role, password] of Object.entries(PASS)) {
      const r = await fetch(`${base}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role, username: role, password, workspace: ws }) });
      tok[`${ws}:${role}`] = ((await r.json()) as any).data.token;
    }
  // every delivered live campaign ends in 3 days, has an approved budget in the current layout and no payments yet
  await col("settlementpayments").deleteMany({});
  for (const c of await col("clearances").find({ status: "APPROVED", deliveryStatus: "DELIVERED" }).toArray()) {
    const al: any = await col("vehicleallotments").findOne({ _id: c.allotment, status: "ACTIVE", activeDriver: { $type: "objectId" } });
    const v: any = al && (await col("vehicles").findOne({ _id: al.vehicle }));
    const b: any = al && (await col("budgets").findOne({ vehicle: al.trackingVehicle }));
    if (!al || al.campaignState === "HALTED" || v?.availability?.status !== "IN_USE" || b?.approvalStatus !== "APPROVED" || b.data?.schemaVersion !== 2) continue;
    const p: any = await col("trackingprojects").findOne({ _id: al.project });
    const road = p.projectType === "ROADSHOW";
    const [f, t, n] = road ? ["startDate", "endDate", "numberOfDays"] : ["fromDate", "toDate", "totalDaysOfWork"];
    await col("trackingprojects").updateOne({ _id: p._id }, { $set: { [`details.${f}`]: add(today, -6), [`details.${t}`]: END, [`details.${n}`]: 10, ...(road ? { "details.sundayHalt": "NO", "details.kmAllotted": "90 KM per day" } : {}) } });
    await col("vehicleallotments").updateOne({ _id: al._id }, { $set: { projectEnd: END, nextAvailableAt: null } });
    await col("vehicles").updateOne({ _id: al.vehicle }, { $set: { "availability.project.endDate": END, "availability.nextAvailableAt": null, "availability.nextAvailableDate": null, "availability.nextAvailableTime": null } });
    await col("drivers").updateOne({ _id: al.activeDriver }, { $set: { "availability.project.endDate": END } });
    await col("budgets").updateOne({ _id: b._id }, { $set: { "data.onRoadDate": add(today, -6), "data.completionDate": END, "data.numberOfDays": 10 } });
    live[p.projectType].push({ ws: p.projectType, tv: String(al.trackingVehicle), al, vehicle: al.vehicle, driver: al.activeDriver, project: p._id });
  }
  // the dev seed has no on-road Signage vehicle: the second Roadshow one becomes a Signage job
  const s = !live.SIGNAGE.length && live.ROADSHOW.length > 1 && live.ROADSHOW.pop();
  if (s) {
    assert.notEqual(String(s.project), String(live.ROADSHOW[0].project));
    await col("trackingprojects").updateOne({ _id: s.project }, { $set: { projectType: "SIGNAGE", "details.fromDate": add(today, -6), "details.toDate": END, "details.totalDaysOfWork": 10, "details.location": "Madurai" } });
    for (const c of ["clearances", "vehicleallotments"]) await col(c).updateMany({ project: s.project }, { $set: { projectType: "SIGNAGE" } });
    await col("vehicles").updateOne({ _id: s.vehicle as any }, { $set: { "availability.project.projectType": "SIGNAGE" } });
    await col("drivers").updateOne({ _id: s.driver as any }, { $set: { "availability.project.projectType": "SIGNAGE" } });
    live.SIGNAGE.push({ ...s, ws: "SIGNAGE", al: { ...s.al, projectType: "SIGNAGE" } });
  }
  console.log(`on road: ${live.ROADSHOW.length} roadshow, ${live.SIGNAGE.length} signage`);
  assert.ok(live.ROADSHOW.length && live.SIGNAGE.length, "the dev seed has an on-road vehicle of each vertical");
});
after(async () => {
  server.close();
  assert.match(mongoose.connection.name, /_test_/);
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  fs.rmSync(storageDir, { recursive: true, force: true });
});

test("helpers: buffer end skips Sunday; days and KM grow with the extension; the project is not touched", () => {
  assert.equal(autoCompleteAt("2027-01-01"), "2027-01-02T12:30"); // Friday -> Saturday
  assert.equal(autoCompleteAt("2027-01-02"), "2027-01-04T12:30"); // Saturday -> Monday
  const p = { projectType: "ROADSHOW", details: { startDate: "2027-01-01", endDate: "2027-01-02", numberOfDays: 2, sundayHalt: "YES" } };
  assert.deepEqual(withExtension(p, { extendedTo: "2027-01-05" }).details, { ...p.details, endDate: "2027-01-05", numberOfDays: 4 }); // Sunday 3rd is a halt day
  assert.equal(withExtension(p, {}), p);
  assert.equal(withExtension(p, { extendedTo: "2027-01-01" }), p);
  assert.equal(p.details.endDate, "2027-01-02");
});

test("list and roles", async () => {
  for (const ws of ["ROADSHOW", "SIGNAGE"]) {
    const r = await row(live[ws][0]);
    assert.deepEqual([r.campaignToDate, r.halted, r.completionConfirmed, r.request], [END, false, false, null]);
    const other = ws === "ROADSHOW" ? "SIGNAGE" : "ROADSHOW";
    assert.ok(!ok(await api(other, "RBP", "GET", "/campaign-extensions/expiring")).items.some((i: any) => i.trackingVehicle === live[ws][0].tv), "other workspace");
    assert.equal((await api(other, "RBP", "POST", `/campaign-extensions/vehicles/${live[ws][0].tv}/complete`, {})).status, 404);
  }
  assert.equal((await api("ROADSHOW", "RSA", "GET", "/campaign-extensions/expiring")).status, 403);
  assert.equal((await api("ROADSHOW", "RBP", "GET", "/campaign-extensions/delays")).status, 403);
  assert.equal((await row(live.ROADSHOW[0])).daysLeft, 3);
  assert.equal(ok(await api("ROADSHOW", "RBP", "GET", "/campaign-extensions/expiring/count")).count, ok(await api("ROADSHOW", "RBP", "GET", "/campaign-extensions/expiring")).total);
  // after the end date: the live countdown to the automatic completion, 3 working hours
  const at = new Date(`${autoCompleteAt(END)}:00+05:30`);
  const late = (await runInWorkspace("ROADSHOW" as any, () => listExpiring({}, new Date(at.getTime() - 3600_000)))).items.find((i: any) => i.trackingVehicle === live.ROADSHOW[0].tv);
  assert.deepEqual(late.autoComplete, { at: at.toISOString(), from: new Date(at.getTime() - 3 * 3600_000).toISOString() });
  // a Next Available time set by RBP decides instead, even after the buffer: still listed until then
  const next = new Date(at.getTime() + 2 * 3600_000);
  await col("vehicleallotments").updateOne({ _id: live.ROADSHOW[0].al._id }, { $set: { nextAvailableAt: next } });
  const held = (await runInWorkspace("ROADSHOW" as any, () => listExpiring({}, new Date(at.getTime() + 3600_000)))).items.find((i: any) => i.trackingVehicle === live.ROADSHOW[0].tv);
  assert.deepEqual(held.autoComplete, { at: next.toISOString(), from: null });
  await col("vehicleallotments").updateOne({ _id: live.ROADSHOW[0].al._id }, { $set: { nextAvailableAt: null } });
  const early = await runInWorkspace("ROADSHOW" as any, () => listExpiring({}, ist(add(END, -6), "12:00")));
  assert.ok(!early.items.some((i: any) => i.trackingVehicle === live.ROADSHOW[0].tv), "6 days before the end it is not listed");
});

let bdId = "";
test("BD: import is repeatable, search by name / code / email, new BD needs name and code", async () => {
  const rows = [{ name: "Asha BD", email: "asha@example.com", active: true }, { name: "Old BD", email: "old@example.com", active: false }];
  assert.deepEqual(await importBd(rows, "T"), { added: 2, existing: 0 });
  assert.deepEqual(await importBd(rows, "T"), { added: 0, existing: 2 });
  const find = async (s: string) => ok(await api("ROADSHOW", "RBP", "GET", `/campaign-extensions/bd?q=${encodeURIComponent(s)}`));
  bdId = (await find("asha@"))[0]._id;
  assert.equal((await find("old")).length, 0, "inactive people are not offered");
  const add1 = (b: object) => api("ROADSHOW", "RBP", "POST", "/campaign-extensions/bd", b);
  assert.equal((await add1({ name: "X" })).status, 400);
  assert.equal((await add1({ employeeCode: "E1" })).status, 400);
  ok(await add1({ name: "Ravi", employeeCode: "emp-7" }));
  assert.equal((await find("EMP-7"))[0].name, "Ravi");
  assert.equal((await add1({ name: "Ravi 2", employeeCode: "EMP-7" })).status, 409);
});

test("Campaign Extend (Roadshow): proof, BD, budget with the extra amount, RSOM approval, new end date in every login", async () => {
  const x = live.ROADSHOW[0];
  const to = add(END, 4);
  const post = (b: object) => api(x.ws, "RBP", "POST", `/campaign-extensions/vehicles/${x.tv}`, { type: "CAMPAIGN_EXTENDED", ...b });
  assert.equal((await upload(x.ws, "/campaign-extensions/proof", "a.pdf", "application/pdf", 1024 * 1024 + 1)).status, 413);
  assert.equal((await upload(x.ws, "/campaign-extensions/proof", "a.png", "image/png", 100)).status, 400);
  const proof = ok(await upload(x.ws, "/campaign-extensions/proof", "a.pdf", "application/pdf", 2000));
  assert.equal((await post({ billing: "FOC", bdId, bdEmployeeCode: "EMP-1", toDate: to })).status, 400, "proof");
  assert.equal((await post({ billing: "FOC", bdId, toDate: to, proof })).status, 400, "an imported BD needs the code once");
  assert.equal((await post({ billing: "FOC", bdId, bdEmployeeCode: "EMP-1", toDate: END, proof })).status, 400, "date");
  assert.equal((await post({ bdId, bdEmployeeCode: "EMP-1", toDate: to, proof })).status, 400, "billing");
  const r = ok(await post({ billing: "BILLABLE", bdId, bdEmployeeCode: "EMP-1", toDate: to, proof }));
  assert.deepEqual([r.status, r.bd.employeeCode], ["BUDGET_REQUIRED", "EMP-1"]);
  assert.equal((await post({ billing: "FOC", bdId, toDate: to, proof })).status, 409, "one open request");
  assert.equal((await api(x.ws, "RBP", "POST", `/campaign-extensions/vehicles/${x.tv}/complete`, {})).status, 409);

  // the budget page opens on the new period; nothing has changed yet
  const page = ok(await api(x.ws, "RBP", "GET", `/budgets/vehicle/${x.tv}`));
  assert.deepEqual([page.extension.type, page.context.campaignTo, page.context.numberOfDays, page.context.km.totalAllowedKm >= 90 * 14], ["CAMPAIGN_EXTENDED", to, 14, true]);
  assert.equal((await allotment(x)).projectEnd, END);
  const { id, b, body } = await budgetBody(x.tv, { completionDate: to, numberOfDays: 14 });
  const salary = Number(body.salaryAmount) + 250;
  const saved = ok(await api(x.ws, "RBP", "PUT", `/budgets/${id}`, { ...body, salaryAmount: salary }));
  assert.deepEqual([saved.approvalStatus, saved.extension.type], ["PENDING", "CAMPAIGN_EXTENDED"]);
  assert.equal(saved.data.salaryAmount, salary);
  assert.equal(ok(await api(x.ws, "RBP", "GET", `/settlements/projects/${x.tv}`)).approvedBudgetAmount, b.total, "the approved budget stays in force");
  const listed = ok(await api(x.ws, "RSOM", "GET", "/approvals?status=PENDING&limit=100")).items.find((i: any) => i.budgetId === id);
  assert.deepEqual([listed.extension.type, listed.campaignTo], ["CAMPAIGN_EXTENDED", to]);
  const review = ok(await api(x.ws, "RSOM", "GET", `/approvals/${id}`));
  assert.equal(review.context.campaignTo, to);
  assert.match(review.revisionOfApproved.reason, /^CAMPAIGN EXTENDED · .* · Billable/);
  assert.equal((await api(x.ws, "RBP", "POST", `/campaign-extensions/${r._id}/cancel`, {})).status, 409, "with RSOM");

  // rejected once: the old budget and date stay in force, RBP corrects it, it is still an extension
  ok(await api(x.ws, "RSOM", "POST", `/approvals/${id}/reject`, { version: saved.currentVersion, reason: "Too high", fields: [{ field: "salaryAmount", comment: "Reduce" }] }));
  assert.equal((await CampaignExtension.findById(r._id).lean() as any).status, "BUDGET_REJECTED");
  const again = ok(await api(x.ws, "RBP", "PUT", `/budgets/${id}`, { ...(await budgetBody(x.tv, {})).body, salaryAmount: salary - 100 }));
  ok(await api(x.ws, "RBP", "POST", `/budgets/${id}/submit`, {}));
  assert.equal((await CampaignExtension.findById(r._id).lean() as any).status, "BUDGET_PENDING");
  ok(await api(x.ws, "RSOM", "POST", `/approvals/${id}/approve`, { version: again.currentVersion }));

  assert.equal((await CampaignExtension.findById(r._id).lean() as any).status, "APPROVED");
  assert.deepEqual([(await allotment(x)).projectEnd, (await vehicle(x)).availability.project.endDate, (await driver(x)).availability.project.endDate], [to, to, to]);
  assert.equal((await col("trackingprojects").findOne({ _id: x.project }) as any).details.endDate, END, "the shared project keeps its dates");
  const ctx = ok(await api(x.ws, "RBP", "GET", `/settlements/projects/${x.tv}`));
  assert.deepEqual([ctx.campaign.toDate, ctx.campaign.totalDays, ctx.campaign.km.campaignDays], [to, 14, 14]);
  for (const role of ["RBP", "RSA"]) assert.equal(ok(await api(x.ws, role, "GET", "/settlements/on-road?ended=true")).items.find((i: any) => i.trackingVehicle === x.tv).campaignToDate, to);
  const clr = await col("clearances").findOne({ allotment: x.al._id }) as any;
  assert.equal(ok(await api(x.ws, "RSA", "GET", `/rsa-clearances/${clr._id}`)).project.projectTo, to);
  const camp = ok(await api(x.ws, "RBP", "GET", `/vehicle-allotments/${x.al._id}/campaign`));
  assert.equal(camp.campaignTo, to);
  assert.ok(camp.timeline.some((t: any) => t.title === "Campaign extended"));
  assert.ok(ok(await api(x.ws, "RSOP", "GET", "/tracking")).flatMap((p: any) => p.vehicles).some((v: any) => v._id === x.tv && v.extendedTo === to));
  assert.equal(await row(x), undefined, "7 days left: no longer expiring");
  // an ordinary revision afterwards is not an extension any more
  const next = ok(await api(x.ws, "RBP", "PUT", `/budgets/${id}`, { ...(await budgetBody(x.tv, {})).body, salaryAmount: salary, revisionReason: "Correction" }));
  assert.equal(next.extension, undefined);
});

test("Vehicle Delay (Signage): no Campaign Extend, RSOM rejects / approves, released meanwhile and taken back on budget approval", async () => {
  const x = live.SIGNAGE[0];
  const post = (b: object) => api(x.ws, "RBP", "POST", `/campaign-extensions/vehicles/${x.tv}`, b);
  assert.equal((await post({ type: "CAMPAIGN_EXTENDED", toDate: add(END, 2) })).status, 400);
  assert.equal((await post({ type: "VEHICLE_DELAY", toDate: add(END, 2) })).status, 400, "reason");
  const first = ok(await post({ type: "VEHICLE_DELAY", toDate: add(END, 2), reason: "Night travel" }));
  assert.equal((await api(x.ws, "RSOM", "POST", `/campaign-extensions/${first._id}/reject`, {})).status, 400, "reason is required");
  ok(await api(x.ws, "RSOM", "POST", `/campaign-extensions/${first._id}/reject`, { remarks: "Not needed" }));
  assert.equal((await row(x)).request, null);
  const second = ok(await post({ type: "VEHICLE_DELAY", toDate: add(END, 2), reason: "Repair" }));
  assert.equal(ok(await api(x.ws, "RSOM", "GET", "/campaign-extensions/delays?status=PENDING")).pending, 1);
  ok(await api(x.ws, "RSOM", "POST", `/campaign-extensions/${second._id}/approve`, {}));
  assert.equal((await api(x.ws, "RSOM", "POST", `/campaign-extensions/${second._id}/reject`, { remarks: "late" })).status, 409);
  assert.equal((await allotment(x)).projectEnd, END, "the delay approval alone moves nothing");

  // the old end date and its buffer pass while the budget is pending
  const release = new Date(`${autoCompleteAt(END)}:00+05:30`);
  await runDriverAvailabilityJob(new Date(release.getTime() - 60_000));
  await runAvailabilityJob(new Date(release.getTime() - 60_000));
  assert.deepEqual([(await vehicle(x)).availability.status, (await driver(x)).availability.status], ["IN_USE", "IN_USE"], "held during the buffer");
  await runAvailabilityJob(release);
  assert.deepEqual([(await vehicle(x)).availability.status, (await driver(x)).availability.status, (await allotment(x)).status], ["AVAILABLE", "AVAILABLE", "RELEASED"]);
  assert.equal((await row(x)).released, true, "the open request stays in the list");
  await col("vehicles").updateOne({ _id: x.vehicle as any }, { $set: { "availability.availableFromDate": add(today, -1), "availability.nextAvailableAt": `${add(today, -1)}T00:00` } });
  await col("drivers").updateOne({ _id: x.driver as any }, { $set: { "availability.availableFromDate": add(today, -1) } });

  // no extra amount at all is allowed
  const { id, body } = await budgetBody(x.tv, {});
  const saved = ok(await api(x.ws, "RBP", "PUT", `/budgets/${id}`, body));
  assert.equal(saved.extension.type, "VEHICLE_DELAY");
  ok(await api(x.ws, "RSOM", "POST", `/approvals/${id}/approve`, { version: saved.currentVersion }));
  const a = await allotment(x);
  assert.deepEqual([a.status, a.projectEnd, String(a.activeDriver), (await vehicle(x)).availability.status, (await driver(x)).availability.status], ["ACTIVE", add(END, 2), String(x.driver), "IN_USE", "IN_USE"]);
  assert.equal(ok(await api(x.ws, "RBP", "GET", `/settlements/projects/${x.tv}`)).campaign.toDate, add(END, 2), "delay days count in the settlement");
});

test("Complete: confirmed, still extendable, released at midnight without the buffer; cancel frees the request", async () => {
  const x = live.SIGNAGE[0];
  const end = add(END, 2);
  assert.equal((await api(x.ws, "RBP", "POST", `/campaign-extensions/vehicles/${x.tv}/complete`, {})).status, 409, "more than one day left");
  const complete = () => runInWorkspace(x.ws as any, () => confirmCompletion(x.tv, "RBP", ist(add(end, -1), "10:00")));
  await complete();
  await assert.rejects(complete(), /already marked/);
  assert.equal((await row(x)).completionConfirmed, true);
  // the campaign ended yesterday and its 3 hours are running: it can still be extended
  await col("trackingvehicles").updateOne({ _id: new mongoose.Types.ObjectId(x.tv) }, { $set: { extendedTo: null } });
  const past = await col("trackingprojects").findOneAndUpdate({ _id: x.project }, { $set: { "details.toDate": add(today, -1) } }) as any;
  const late = ok(await api(x.ws, "RBP", "POST", `/campaign-extensions/vehicles/${x.tv}`, { type: "VEHICLE_DELAY", toDate: add(today, 1), reason: "Late" }));
  ok(await api(x.ws, "RBP", "POST", `/campaign-extensions/${late._id}/cancel`, {}));
  await col("trackingprojects").updateOne({ _id: x.project }, { $set: { "details.toDate": past.details.toDate } });
  await col("trackingvehicles").updateOne({ _id: new mongoose.Types.ObjectId(x.tv) }, { $set: { extendedTo: end } });
  await complete();
  const r = ok(await api(x.ws, "RBP", "POST", `/campaign-extensions/vehicles/${x.tv}`, { type: "VEHICLE_DELAY", toDate: add(end, 1), reason: "Tyre" }));
  assert.equal((await row(x)).completionConfirmed, false, "asking for more days withdraws the completion");
  ok(await api(x.ws, "RBP", "POST", `/campaign-extensions/${r._id}/cancel`, {}));
  await complete();
  await runAvailabilityJob(ist(add(end, 1), "00:00"));
  assert.deepEqual([(await vehicle(x)).availability.status, (await driver(x)).availability.status, (await allotment(x)).status], ["AVAILABLE", "AVAILABLE", "RELEASED"]);
  const extended = live.ROADSHOW[0]; // extended to END + 4: the old date released neither its vehicle nor its driver
  await runDriverAvailabilityJob(ist(add(END, 3), "20:00"));
  await runAvailabilityJob(ist(add(END, 3), "20:00"));
  assert.deepEqual([(await vehicle(extended)).availability.status, (await driver(extended)).availability.status], ["IN_USE", "IN_USE"]);
});
