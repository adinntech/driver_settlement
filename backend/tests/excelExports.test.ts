// Payment Excel exports: full bank account numbers (never masked) and one row per expense item with its reason. No database.
/* eslint-disable @typescript-eslint/no-explicit-any */
process.env.JWT_SECRET = "test-secret";

import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";

const { seal } = await import("../src/utils/secureField.js");
const { accountsExport, expenseLines } = await import("../src/services/settlementReports.service.js");

const base = (over: object) => ({
  category: "DAILY", status: "APPROVED", trackupNumber: "TU-1", pifNumber: "PIF-1", clientName: "Client A", projectType: "ROADSHOW", vehicleNo: "TN01AB1234",
  driverNumber: "DR-1", driverName: "Murugan K", fromDate: "2026-11-01", toDate: "2026-11-03", amount: 0, submittedBy: "rbp", submittedAt: new Date("2026-11-04T05:00:00Z"),
  reviewedBy: "rsom", reviewedAt: new Date("2026-11-05T05:00:00Z"), ...over,
});
const bank = (n: string) => ({ accountName: "Murugan K", bankName: "SBI", ifscCode: "SBIN0001234", accountMasked: `XXXXXXXX${n.slice(-4)}`, account: seal(n) });

const daily = base({
  paymentNumber: "DVP-1", amount: 4350, bank: bank("123456789012"),
  data: {
    dieselEntries: [{ amount: 2000, mode: "CASH", reference: "Bunk 4", date: "2026-11-01" }], foodAmount: 900, salaryAdvance: 0,
    expenses: [
      { optionKey: "STAY", optionLabel: "Stay", description: "Lodge, Madurai, 2 nights", amount: 1200 },
      { optionKey: "TRAVEL", optionLabel: "Travel", description: "Bus to depot", amount: 350 },
      { optionKey: "OTHERS", optionLabel: "Other", description: "Puncture repair", amount: 150 },
      { optionKey: "OTHERS", optionLabel: "Other", description: "Advance recovered", amount: 250, deduct: true },
    ],
  },
});
const final = base({
  paymentNumber: "DSE-1", category: "FINAL", status: "COMPLETED", amount: 900, bank: bank("987654321098"),
  data: { expenses: [{ category: "FOOD_ALLOWANCE", label: "Food Allowance", description: "On-road days", quantity: 3, cost: 300, claimed: 900, approved: 800 }] },
});
const unreadable = base({ paymentNumber: "DVP-2", status: "PENDING", amount: 10, bank: { ...bank("111122223333"), account: { iv: "x", tag: "y", data: "z" } }, data: { foodAmount: 10 } });

async function sheets(rows: any[]) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await accountsExport(rows, "Payments")) as any);
  const read = (ws: ExcelJS.Worksheet) => {
    const head = (ws.getRow(1).values as unknown[]).slice(1).map(String);
    const out: Record<string, unknown>[] = [];
    for (let r = 2; r <= ws.rowCount; r++) {
      const vals = (ws.getRow(r).values as unknown[]).slice(1);
      out.push(Object.fromEntries(head.map((h, i) => [h, vals[i] ?? ""])));
    }
    return out;
  };
  return { names: wb.worksheets.map((w) => w.name), payments: read(wb.worksheets[0]), lines: read(wb.getWorksheet("Expense Lines")!) };
}

test("the accounts export carries the full account number on every status, never the masked form", async () => {
  const { names, payments } = await sheets([daily, final, unreadable]);
  assert.deepEqual(names, ["Payments", "Expense Lines"]);
  const acc = (no: string) => payments.find((r) => r["Payment No"] === no)?.["Account Number"];
  assert.equal(acc("DVP-1"), "123456789012");
  assert.equal(acc("DSE-1"), "987654321098", "a completed payment keeps its full number too");
  assert.equal(acc("DVP-2"), "", "an unreadable number is left blank, not replaced by the masked copy");
  for (const r of payments) assert.ok(!/X{4,}/.test(String(r["Account Number"])), "no masked account number in the export");
  const reason = (no: string) => payments.find((r) => r["Payment No"] === no)?.["Reason"];
  assert.equal(reason("DVP-1"), "Diesel - CASH · Bunk 4: 2000; Food: 900; Stay - Lodge, Madurai, 2 nights: 1200; Travel - Bus to depot: 350; Other - Puncture repair: 150; Other - Advance recovered: -250");
  assert.equal(reason("DSE-1"), "", "no Reason for a Final Settlement");
});

test("every daily payment item is its own row with its reason, description and amount", async () => {
  const { lines } = await sheets([daily]);
  assert.deepEqual(lines.map((r) => [r["Line Type"], r["Reason / Category"], r["Description"], r["Amount (INR)"]]), [
    ["Payment", "Diesel", "CASH · Bunk 4", 2000],
    ["Payment", "Food", "", 900],
    ["Payment", "Stay", "Lodge, Madurai, 2 nights", 1200],
    ["Payment", "Travel", "Bus to depot", 350],
    ["Payment", "Other", "Puncture repair", 150],
    ["Deduction", "Other", "Advance recovered", 250],
  ]);
  const first = lines[0];
  assert.deepEqual([first["Payment No"], first["Driver Code"], first["Driver Name"], first["Client"], first["Vehicle No"], first["PIF No"], first["Status"], first["Date"], first["Submitted By"], first["Approved By"]],
    ["DVP-1", "DR-1", "Murugan K", "Client A", "TN01AB1234", "PIF-1", "APPROVED", "2026-11-01", "rbp", "rsom"]);
  assert.equal(first["Submitted On"], "2026-11-04 10:30");
});

test("final settlement lines keep quantity, cost, claimed and approved amounts; missing data adds no rows", () => {
  const [line] = expenseLines(final);
  assert.deepEqual([line.reason, line.description, line.quantity, line.cost, line.amount, line.approvedAmount], ["Food Allowance", "On-road days", 3, 300, 900, 800]);
  assert.deepEqual(expenseLines(base({ paymentNumber: "DVP-3" })), [], "a payment without saved data gives no lines and does not throw");
});
