/* eslint-disable @typescript-eslint/no-explicit-any */
// Project Code beside every Trackup Number: API records and every Excel export, checked against the database. Own test database.
process.env.ROADSHOW = "on";
process.env.MONGO_URI = "mongodb://127.0.0.1:27017/driver_settlement_test_project_codes";
process.env.JWT_SECRET = "test-secret";
for (const [r, p] of [["RBP", "p2"], ["RSOM", "p3"], ["RSA", "p4"], ["RSO", "p5"]]) {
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
import "./dataEntryUser.js";

const { config: cfg } = await import("../src/config/index.js");
cfg.mongoUri = process.env.MONGO_URI!;
cfg.env = "test";
const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), "ds-project-codes-test-"));
cfg.storage.localDir = storageDir;
const { default: app } = await import("../src/app.js");
const { connectDB } = await import("../src/db/connect.js");
const { seedUsers } = await import("../src/services/auth.service.js");
const { seedDevData } = await import("../src/seed/devSeed.js");
const { SettlementPayment } = await import("../src/models/SettlementPayment.js");
const { addProjectCodes } = await import("../src/middleware/projectCodes.js");
const { accountsExport, reportWorkbook } = await import("../src/services/settlementReports.service.js");
const { outstandingExport } = await import("../src/services/monitoringExport.service.js");
const { settlementSuspenseExport } = await import("../src/services/suspenseRecordsExport.service.js");

let server: Server;
let base = "";
const tok: Record<string, string> = {};
const byPif = new Map<string, string>();
const byTrackup = new Map<string, string>();

const get = async (role: string, url: string) => ((await (await fetch(`${base}${url}`, { headers: { Authorization: `Bearer ${tok[role]}` } })).json()) as any).data;

before(async () => {
  await connectDB();
  assert.match(mongoose.connection.name, /_test_/);
  await mongoose.connection.dropDatabase();
  await seedUsers();
  await seedDevData();
  const db = mongoose.connection.db!;
  const codes = new Map((await db.collection("trackingprojects").find().toArray()).map((p) => [String(p._id), p.projectCode as string]));
  for (const v of await db.collection("trackingvehicles").find().toArray()) {
    byPif.set(v.pifNumber, codes.get(String(v.project))!);
    byTrackup.set(v.trackupNumber, codes.get(String(v.project))!);
  }
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  for (const [role, password] of [["RBP", "p2"], ["RSOM", "p3"], ["RSA", "p4"], ["RSO", "p5"]]) {
    const r = await fetch(`${base}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role, username: role, password }) });
    tok[role] = ((await r.json()) as any).data.token;
  }
});
after(async () => {
  server.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  fs.rmSync(storageDir, { recursive: true, force: true });
});

test("records carry their own project's code; a missing project gives null; nothing else changes", async () => {
  const [pif] = byPif.keys();
  const body = { a: [{ trackupNumber: "JS-NONE", pifNumber: "PIF-NONE" }, { trackupNumber: [...byTrackup.keys()][0] }], b: { trackupNumber: "x", pifNumber: pif, projectCode: "kept" }, c: { pifNumber: pif } };
  const out = await addProjectCodes(structuredClone(body)) as any;
  assert.equal(out.a[0].projectCode, null);
  assert.equal(out.a[1].projectCode, [...byTrackup.values()][0]);
  assert.equal(out.b.projectCode, "kept");
  assert.equal("projectCode" in out.c, false);
});

test("list APIs of every workspace return the project code with each Trackup Number", async () => {
  const lists: [string, string][] = [
    ["RBP", "/vehicle-allotments/projects?limit=50"], ["RBP", "/vehicle-allotments?limit=100"], ["RBP", "/settlements/projects?limit=100"],
    ["RSOM", "/approvals?limit=50"], ["RSA", "/settlements?limit=100"], ["RSO", "/settlements?limit=100"], ["RSA", "/rsa/projects?limit=100"], ["RSA", "/rsa/payments?limit=100"], ["RSA", "/rsa-clearances?limit=100"], ["RBP", "/on-road-vehicles?limit=100"], ["RBP", "/tracking"],
    ["RBP", "/vehicles?limit=100"], ["RBP", "/settlements/on-road?limit=100"],
  ];
  let checked = 0;
  for (const [role, url] of lists) {
    const data = await get(role, url);
    assert.ok(data, `no data from ${url}`);
    const walk = (o: any): void => {
      if (!o || typeof o !== "object") return;
      if (typeof o.trackupNumber === "string" && o.trackupNumber) {
        assert.equal(o.projectCode, (o.pifNumber ? byPif.get(o.pifNumber) : byTrackup.get(o.trackupNumber)) ?? null, `${url} ${o.pifNumber}`);
        checked++;
      }
      Object.values(o).forEach(walk);
    };
    walk(data);
  }
  assert.ok(checked > 20, String(checked));
});

/** Every sheet: the cell before each Trackup header is "Project Code", and each row holds its own project's code. */
async function checkWorkbook(buffer: Buffer, label: string): Promise<number> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as any);
  let headers = 0;
  for (const ws of wb.worksheets) {
    ws.eachRow((row, at) => {
      const cells = (row.values as unknown[]).slice(1).map((v) => String(v ?? ""));
      const t = cells.findIndex((v) => /^Trackup (No|Number)$/.test(v));
      if (t < 0) return;
      headers++;
      assert.equal(cells[t - 1], "Project Code", `${label} / ${ws.name}`);
      assert.equal(cells.filter((v) => v === "Project Code").length, 1, `${label} / ${ws.name} duplicate`);
      const pifAt = cells.findIndex((v) => /^PIF (No|Number)$/.test(v));
      for (let i = at + 1; i <= ws.rowCount; i++) {
        const pif = String(ws.getRow(i).getCell(pifAt + 1).value ?? "");
        if (byPif.has(pif)) assert.equal(ws.getRow(i).getCell(t).value, byPif.get(pif), `${label} / ${ws.name} row ${i}`);
      }
    });
  }
  return headers;
}

test("every Excel export with a Trackup column has Project Code immediately before it, on every sheet", async () => {
  assert.equal(await checkWorkbook((await reportWorkbook("approved-payments", {})).buffer, "approved payments"), 1);
  assert.equal(await checkWorkbook((await reportWorkbook("driver-salary", {})).buffer, "driver salary"), 1);
  const docs = await SettlementPayment.find().lean();
  assert.equal(await checkWorkbook((await accountsExport(docs)), "accounts export"), 1);
  assert.equal(await checkWorkbook((await outstandingExport({})).buffer, "monitoring outstanding"), 2);
  for (const kind of ["vehicle-mis", "driver-list"]) assert.equal(await checkWorkbook((await reportWorkbook(kind, {})).buffer, kind), 0);
});

test("suspense records workbook: the Project Code line sits just above Trackup / JS No", async () => {
  const p: any = await SettlementPayment.findOne({ category: "FINAL" }).lean();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await settlementSuspenseExport(String(p._id), "excel")).buffer as any);
  const keys: string[] = [];
  const values: unknown[] = [];
  wb.worksheets[0].eachRow((r) => { keys.push(String(r.getCell(1).value ?? "")); values.push((r.values as unknown[]).slice(2).find(Boolean)); });
  const at = keys.indexOf("Trackup / JS No");
  assert.equal(keys[at - 1], "Project Code");
  assert.equal(values[at - 1], byPif.get(p.pifNumber));
});
