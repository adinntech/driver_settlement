/* eslint-disable @typescript-eslint/no-explicit-any */
// Project lists per workspace; payment lists, reports and exports common to both, with the Vertical filter of the shared lists. Own test database.
process.env.MONGO_URI = "mongodb://127.0.0.1:27017/driver_settlement_test_vertical";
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
import ExcelJS from "exceljs";

const { config: cfg } = await import("../src/config/index.js");
cfg.mongoUri = process.env.MONGO_URI!;
cfg.env = "test";
const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), "ds-vertical-test-"));
cfg.storage.localDir = storageDir;
const { default: app } = await import("../src/app.js");
const { connectDB } = await import("../src/db/connect.js");
const { seedUsers } = await import("../src/services/auth.service.js");
const { seedDevData } = await import("../src/seed/devSeed.js");
const { TrackingProject } = await import("../src/models/TrackingProject.js");

let server: Server;
let base = "";
const WS = ["ROADSHOW", "SIGNAGE"] as const;
type Ws = (typeof WS)[number];
const tok: Record<string, string> = {};
const call = (ws: Ws, role: string, url: string) => fetch(`${base}${url}`, { headers: { Authorization: `Bearer ${tok[ws + role]}` } });
const get = async (ws: Ws, role: string, url: string) => {
  const res = await call(ws, role, url);
  assert.equal(res.status, 200, url);
  return ((await res.json()) as any).data;
};
// RSA payment history has always called its vertical filter paymentFor
const q = (url: string, vertical: string) => `${url}${url.includes("?") ? "&" : "?"}${url.startsWith("/rsa/payments?") ? "paymentFor" : "projectType"}=${vertical}`;

before(async () => {
  await connectDB();
  assert.match(mongoose.connection.name, /_test_/);
  await mongoose.connection.dropDatabase();
  await seedUsers();
  await seedDevData();
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  for (const workspace of WS) for (const [role, password] of [["RSOP", "p1"], ["RBP", "p2"], ["RSOM", "p3"], ["RSA", "p4"], ["RSO", "p5"]]) {
    const r = await fetch(`${base}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role, username: role, password, workspace }) });
    tok[workspace + role] = ((await r.json()) as any).data.token;
  }
});
after(async () => {
  server.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  fs.rmSync(storageDir, { recursive: true, force: true });
});

test("each project list holds only the signed-in workspace, and the two together hold everything", async () => {
  const types = new Map((await TrackingProject.find().lean() as any[]).map((p) => [String(p._id), p.projectType]));
  assert.ok(new Set(types.values()).size === 2);
  const { VehicleAllotment } = await import("../src/models/VehicleAllotment.js");
  const lists: [string, string, number?][] = [
    ["RBP", "/settlements/projects?limit=100"],
    ["RBP", "/settlements/on-road?limit=100"],
    ["RSOM", "/approvals?limit=100"],
    ["RSA", "/rsa-clearances?limit=100"],
    ["RBP", "/on-road-vehicles?limit=100"],
    ["RBP", "/vehicle-allotments?limit=100", await VehicleAllotment.countDocuments()],
    ["RBP", "/vehicle-allotments/projects?limit=50"],
    ["RSA", "/rsa/projects?limit=100"],
  ];
  for (const [role, url, total] of lists) {
    let sum = 0;
    for (const ws of WS) {
      const own = await get(ws, role, url);
      assert.ok(own.items.every((x: any) => (x.projectType ?? x.paymentFor) === ws), `${url} ${ws}`);
      sum += own.total;
      // asking for the other vertical finds nothing
      assert.equal((await get(ws, role, q(url, ws === "SIGNAGE" ? "ROADSHOW" : "SIGNAGE"))).total, 0, `${url} ${ws}: other vertical`);
    }
    assert.ok(sum > 0 || !total, url);
    if (total !== undefined) assert.equal(sum, total, url);
  }
  let requests = 0;
  for (const ws of WS) {
    const own = await get(ws, "RSOP", "/tracking");
    assert.ok(own.length && own.every((p: any) => p.projectType === ws));
    requests += own.length;
  }
  assert.equal(requests, types.size);
});

test("payments are one common list: the same records in both workspaces, each once, with the Vertical filter", async () => {
  const { SettlementPayment } = await import("../src/models/SettlementPayment.js");
  const { RsaPayment } = await import("../src/models/RsaPayment.js");
  for (const [url, Model] of [["/settlements?scope=all&limit=100", SettlementPayment], ["/rsa/payments?limit=100", RsaPayment]] as const) {
    const [a, b] = await Promise.all(WS.map((ws) => get(ws, "RSA", url)));
    assert.deepEqual(a, b, url);
    assert.equal(a.total, await Model.countDocuments(), url);
    assert.equal(new Set(a.items.map((x: any) => x._id)).size, a.items.length);
    const split = await Promise.all(WS.map((v) => get("SIGNAGE", "RSA", q(url, v))));
    split.forEach((r, i) => assert.ok(r.items.every((x: any) => (x.projectType ?? x.paymentFor) === WS[i]), `${url} ${WS[i]}`));
    assert.equal(split[0].total + split[1].total, a.total);
  }
});

test("the shared vehicle and driver lists are the same in both workspaces and keep the Vertical filter", async () => {
  for (const url of ["/vehicles?limit=100", "/drivers?limit=100"]) {
    const [a, b] = await Promise.all(WS.map((ws) => get(ws, "RBP", url)));
    assert.deepEqual(a.items.map((x: any) => x._id), b.items.map((x: any) => x._id), url);
    for (const v of WS) {
      const some = await get("SIGNAGE", "RBP", q(url, v));
      assert.ok(some.items.length && some.items.every((x: any) => x.availability?.project?.projectType === v), `${url} ${v}`);
    }
  }
});

test("works with pagination, status and search; summary cards follow it", async () => {
  const url = "/settlements?scope=all&status=APPROVED";
  for (const ws of WS) {
    const all = await get(ws, "RSA", `${url}&limit=100`);
    const second = await get(ws, "RSA", `${url}&limit=1&page=2`);
    assert.equal(second.total, all.total);
    assert.ok(second.items.every((x: any) => x.status === "APPROVED"));
    const list = await get(ws, "RSA", "/settlements?scope=all&limit=100");
    assert.equal(Object.values<any>(list.summary).reduce((s, x) => s + x.count, 0), list.total);
    for (const [role, endpoint, items] of [["RSA", "/rsa-clearances/summary", "/rsa-clearances"], ["RBP", "/on-road-vehicles/summary", "/on-road-vehicles"]] as const)
      assert.equal((await get(ws, role, endpoint)).total, (await get(ws, role, items)).total, `${endpoint} ${ws}`);
    assert.equal((await get(ws, "RSA", "/rsa/payments/summary")).totalEntries, (await get(ws, "RSA", "/rsa/payments")).total);
  }
});

test("reports and exports carry the Vertical column; payment reports cover both workspaces and can be filtered", async () => {
  const vertical = async (res: Response) => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await res.arrayBuffer()) as any);
    const values: unknown[] = [];
    let column = 0;
    wb.worksheets[0].eachRow((row) => {
      if (!column) row.eachCell((c, i) => { if (c.value === "Vertical") column = i; });
      else values.push(row.getCell(column).value);
    });
    assert.ok(column, "Vertical column");
    return values.filter((v) => v === "Roadshow" || v === "Signage");
  };
  for (const [ws, label] of [["ROADSHOW", "Roadshow"], ["SIGNAGE", "Signage"]] as const) {
    for (const kind of ["approved-payments", "driver-salary"]) {
      const all = await get(ws, "RSO", `/settlements/reports/${kind}`);
      const own = await get(ws, "RSO", `/settlements/reports/${kind}?projectType=${ws}`);
      assert.ok(own.every((x: any) => x.projectType === label), kind);
      assert.equal(own.length, all.filter((x: any) => x.projectType === label).length, kind);
      assert.equal((await vertical(await call(ws, "RSO", `/settlements/reports/${kind}/export`))).length, all.length, kind);
    }
    // shared lists: the filter still applies
    for (const kind of ["driver-list", "vehicle-mis"]) {
      const rows = await get(ws, "RSO", `/settlements/reports/${kind}?projectType=SIGNAGE`);
      assert.ok(rows.length && rows.every((x: any) => x.projectType === "Signage"), kind);
      assert.ok((await vertical(await call(ws, "RSO", `/settlements/reports/${kind}/export?projectType=SIGNAGE`))).every((v) => v === "Signage"), kind);
    }
    const exported = await vertical(await call(ws, "RSA", "/settlements/export/filtered"));
    assert.deepEqual([...new Set(exported)].sort(), ["Roadshow", "Signage"]);
    const filtered = await vertical(await call(ws, "RSA", `/settlements/export/filtered?projectType=${ws}`));
    assert.ok(filtered.length && filtered.every((v) => v === label));
  }
});
