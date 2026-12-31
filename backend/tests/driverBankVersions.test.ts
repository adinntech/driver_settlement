// RSA edits a driver's bank details as new immutable versions; RBP cannot edit an onboarded driver.
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-secret";
for (const [r, u, p] of [["RSOP", "RSOP", "pass2"], ["RBP", "RBP", "123123"], ["RSA", "RSA", "pass4"]]) {
  process.env[`${r}_USERNAME`] = u;
  process.env[`${r}_PASSWORD`] = p;
}
process.env.STORAGE_TYPE = "local";

/* eslint-disable @typescript-eslint/no-explicit-any */
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import type { Server } from "node:http";

// SAFETY: modules are imported dynamically after the config points at the throw-away test database.
const { config: cfg } = await import("../src/config/index.js");
cfg.mongoUri = "mongodb://127.0.0.1:27017/driver_settlement_test_driver_bank_versions";
cfg.storage.type = "local";
const { default: app } = await import("../src/app.js");
const { connectDB } = await import("../src/db/connect.js");
const { seedUsers } = await import("../src/services/auth.service.js");
const { Driver, DriverBankVersion } = await import("../src/models/Driver.js");

let server: Server;
let base = "";
const tokens: Record<string, string> = {};
const call = async (path: string, method = "GET", body?: unknown, role?: string) => {
  const res = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(role ? { Authorization: `Bearer ${tokens[role]}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as any };
};
const BANK = { accountName: "Murugan K", bankName: "State Bank of India", accountNumber: "123456789012", ifscCode: "SBIN0001234" };
let id = "";

before(async () => {
  await connectDB();
  assert.match(mongoose.connection.name, /_test_/, "refusing to drop a non-test database");
  await mongoose.connection.dropDatabase();
  await DriverBankVersion.init();
  await seedUsers();
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  for (const [role, u, p] of [["RBP", "RBP", "123123"], ["RSA", "RSA", "pass4"], ["RSOP", "RSOP", "pass2"]])
    tokens[role] = (await call("/auth/login", "POST", { role, username: u, password: p, workspace: "SIGNAGE" })).body.data.token;
  id = String((await Driver.create({ driverName: "Murugan", driverNumber: "DR-0001", driverType: "COMPANY_DRIVER", mobileNumber: "+91 9876543210", mobileDigits: "9876543210", ...BANK, createdBy: "RBP", updatedBy: "RBP" }))._id);
});
after(async () => {
  await mongoose.disconnect();
  server?.close();
});

test("RSA edit: a new version per save; the onboarded record and every earlier value are preserved", async () => {
  const one = await call(`/monitoring/drivers/${id}/bank`, "PUT", { ...BANK, bankName: "HDFC Bank", ifscCode: "hdfc0004321" }, "RSA");
  assert.equal(one.status, 200, JSON.stringify(one.body));
  assert.deepEqual(one.body.data.versions.map((v: any) => v.version), [2, 1]);
  const two = await call(`/monitoring/drivers/${id}/bank`, "PUT", { ...BANK, bankName: "HDFC Bank", ifscCode: "HDFC0004321", accountNumber: "999988887777" }, "RSA");
  assert.equal(two.status, 200);
  const list = (await call(`/monitoring/drivers/${id}/bank-versions`, "GET", undefined, "RSA")).body.data;
  assert.deepEqual(list.map((v: any) => v.version), [3, 2, 1]);
  assert.deepEqual([list[2].values, list[2].editedBy, list[2].previous], [BANK, "Original record", null]); // as onboarded
  assert.deepEqual([list[1].previous.bankName, list[1].values.bankName, list[1].editedBy], ["State Bank of India", "HDFC Bank", "RSA"]);
  assert.deepEqual([list[0].previous.accountNumber, list[0].values.accountNumber], ["123456789012", "999988887777"]);
  assert.ok(list[0].createdAt);
  const d = (await call(`/monitoring/drivers/${id}`, "GET", undefined, "RSA")).body.data.driver;
  assert.deepEqual(d.bank, { ...BANK, bankName: "HDFC Bank", ifscCode: "HDFC0004321", accountNumber: "999988887777" });
});

test("RSA edit: invalid or unchanged details are refused and create no version", async () => {
  const count = () => DriverBankVersion.countDocuments({ driver: id });
  const n = await count();
  const cur = (await call(`/monitoring/drivers/${id}`, "GET", undefined, "RSA")).body.data.driver.bank;
  for (const bad of [{ accountNumber: "12" }, { accountNumber: "12ab5678" }, { ifscCode: "BAD" }, { accountName: "<x>" }, { bankName: "y".repeat(81) }])
    assert.equal((await call(`/monitoring/drivers/${id}/bank`, "PUT", { ...cur, ...bad }, "RSA")).status, 400, JSON.stringify(bad));
  assert.equal((await call(`/monitoring/drivers/${id}/bank`, "PUT", cur, "RSA")).status, 400); // no change
  assert.equal((await call(`/monitoring/drivers/zzz/bank`, "PUT", cur, "RSA")).status, 400);
  assert.equal((await call(`/monitoring/drivers/${"0".repeat(24)}/bank`, "PUT", cur, "RSA")).status, 404);
  assert.equal(await count(), n);
});

test("versions are immutable", async () => {
  await assert.rejects(() => DriverBankVersion.updateOne({ driver: id }, { $set: { editedBy: "x" } }), /immutable/);
  await assert.rejects(() => DriverBankVersion.deleteMany({ driver: id }), /immutable/);
});

test("roles: RBP reads bank versions but cannot change bank details on any route; RSOP has no access", async () => {
  for (const role of ["RBP", "RSOP"]) {
    assert.equal((await call(`/monitoring/drivers/${id}/bank`, "PUT", { ...BANK, bankName: "Hack" }, role)).status, 403, role);
    assert.equal((await call(`/monitoring/drivers/${id}/bank-versions`, "GET", undefined, role)).status, role === "RBP" ? 200 : 403, role);
  }
  assert.equal((await call(`/drivers/${id}`, "PUT", { driverName: "Murugan", bankName: "Hack" }, "RBP")).status, 403);
  assert.equal((await call(`/vehicle-allotments/${"a".repeat(24)}/drivers/${id}/bank`, "PUT", { ...BANK, bankName: "Hack" }, "RBP")).status, 403);
  assert.equal((await Driver.findById(id).lean() as any).bankName, "HDFC Bank");
  assert.equal((await call(`/drivers/${id}`, "GET", undefined, "RBP")).status, 200); // RBP still views
  assert.equal((await call(`/drivers`, "GET", undefined, "RBP")).status, 200);
});

test("RSA edit through Driver Management also creates a version", async () => {
  const cur = (await call(`/drivers/${id}`, "GET", undefined, "RBP")).body.data;
  const r = await call(`/drivers/${id}`, "PUT", { driverName: cur.driverName, driverType: cur.driverType, mobileNumber: cur.mobileNumber, bankName: "Canara Bank" }, "RSA");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const v = (await call(`/monitoring/drivers/${id}/bank-versions`, "GET", undefined, "RSA")).body.data;
  assert.deepEqual([v[0].version, v[0].previous.bankName, v[0].values.bankName], [4, "HDFC Bank", "Canara Bank"]);
});
