// Suspense records workbook: the Report.xlsx layout, date-wise groups and totals. No database.
/* eslint-disable @typescript-eslint/no-explicit-any */
import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { paymentGroups } from "../src/services/paymentDetailsPdf.service.js";
import { renderPaymentDetailsExcel } from "../src/services/suspenseExcel.js";

const head = { client: "Client A", vehicle: "TN01AB1234", driver: "DR-1/Driver A", accountName: "Driver A", accountNo: "00123456789", bank: "State Bank" };
const payment = (paymentNumber: string, paymentDate: string, data: object, completion: object = {}) =>
  ({ paymentNumber, fromDate: paymentDate, data, completion: { paymentDate, paymentMode: "EPAYMENT", ...completion } });
const load = async (groups: ReturnType<typeof paymentGroups>, over: object = {}) => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await renderPaymentDetailsExcel({ ...head, ...over }, groups)) as any);
  return wb.worksheets[0];
};

test("records are grouped date-wise with daily totals and the overall total", async () => {
  const groups = paymentGroups([], [
    payment("DVP-1", "2026-08-24", { foodAmount: 1200, dieselEntries: [{ amount: 2650.1, reference: "=1+1" }] }, { referenceNumber: "REF-1", referenceDate: "2026-08-23", bankName: "Axis" }),
    payment("DVP-2", "2026-08-22", { foodAmount: 600.2 }),
    payment("DVP-3", "2026-08-24", { salaryAdvance: 100, expenses: [{ optionLabel: "Toll", amount: 50, deduct: true }] }),
  ]);
  const ws = await load(groups);
  const rows: [unknown, unknown][] = [];
  for (let n = 12; n <= ws.rowCount; n++) if (ws.getCell(`B${n}`).value) rows.push([ws.getCell(`B${n}`).value, ws.getCell(`F${n}`).value]);
  const day = (d: string) => new Date(`${d}T00:00:00Z`);
  assert.deepEqual(rows.map(([a]) => a), [day("2026-08-22"), "Food", "Total", day("2026-08-24"), "Diesel - =1+1", "Food", "Salary Advance", "Toll (deduction)", "Total"]);
  assert.deepEqual(rows.filter(([a]) => a === "Total").map(([, v]) => v), [600.2, 3900.1]);
  assert.deepEqual([ws.getCell(`H${ws.rowCount}`).value, ws.getCell(`R${ws.rowCount}`).value], ["Total Payment Amount :", 4500.3]);
  assert.deepEqual([ws.getCell("B2").value, ws.getCell("E4").value, ws.getCell("E6").value, ws.getCell("E8").value, ws.getCell("P4").value, ws.getCell("P6").value, ws.getCell("P8").value],
    ["Payment Details", head.client, head.vehicle, head.driver, head.accountName, "00123456789", head.bank]);
  assert.deepEqual(["B11", "F11", "G11", "H11", "K11", "N11", "R11"].map((c) => ws.getCell(c).value), ["Description", "Amount", "Mode", "Payment Date", "Check/DD Date", "Check/DD No", "Bank Name"]);
  assert.deepEqual([ws.getCell("F13").numFmt, ws.getCell("B12").numFmt, ws.getCell("B13").border?.top?.style], ["0.00", "dd-mm-yyyy", "thin"]);
  assert.ok(ws.model.merges.includes("B2:T2") && ws.model.merges.includes("B13:E13"));
  const diesel = ws.getCell("B16");
  assert.equal(typeof diesel.value, "string", "typed text is never a formula");
  assert.deepEqual([ws.getCell("H16").value, ws.getCell("K16").value, ws.getCell("N16").value, ws.getCell("R16").value], [day("2026-08-24"), day("2026-08-23"), "REF-1", "Axis"]);
});

test("missing optional fields stay blank; no records gives a zero total", async () => {
  const ws = await load(paymentGroups([], [payment("DVP-1", "2026-08-22", { foodAmount: 10 })]), { accountName: "", accountNo: "", bank: "" });
  for (const c of ["P4", "P6", "P8", "K13", "N13", "R13"]) assert.equal(ws.getCell(c).value || "", "", c);
  const empty = await load([]);
  assert.equal(empty.getCell(`R${empty.rowCount}`).value, 0);
});
