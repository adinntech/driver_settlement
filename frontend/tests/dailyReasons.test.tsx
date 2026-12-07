// Daily payment reasons in Driver Payments, and Bulk Payment on RSA On Road Vehicles.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { ReasonList } from "../src/components/settlement/PaymentQueue";
import { bulkBody } from "../src/utils/bulkPayment";

const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");

test("every saved reason is listed with its own description and amount; deductions are marked", () => {
  const html = renderToStaticMarkup(<ReasonList lines={[
    { type: "Payment", reason: "Food", description: null, date: null, amount: 900 },
    { type: "Payment", reason: "Others", description: "Lodge stay, Madurai", date: null, amount: 1200 },
    { type: "Payment", reason: "Toll", description: "Krishnagiri plaza", date: null, amount: 285 },
    { type: "Deduction", reason: "Others", description: "Advance recovered", date: null, amount: 250 },
  ]} />);
  assert.equal((html.match(/<li>/g) ?? []).length, 4, "several reasons are never merged into one");
  for (const v of ["<b>Food</b>", "Lodge stay, Madurai", "<b>Toll</b>", "Krishnagiri plaza", "₹900.00", "₹1,200.00", "−₹250.00"]) assert.ok(html.includes(v), v);
  assert.ok(renderToStaticMarkup(<ReasonList lines={[]} />).includes("Not recorded"));
  assert.ok(renderToStaticMarkup(<ReasonList lines={null} />).includes("Not recorded"));
});

test("Reason column: every payment table incl. RSOM and RSO approvals, Daily rows only, hidden while only Final Settlements are listed", () => {
  const q = src("components/settlement/PaymentQueue.tsx");
  assert.ok(q.includes('const showReason = f.category !== "FINAL";'));
  assert.ok(q.includes('{showReason && <td>{p.category === "DAILY" ? <ReasonList lines={p.reasons} /> : "-"}</td>}'));
  assert.ok(q.includes('<DailyBreakdown data={p.data} reasons={p.reasons} />'), "the payment popup lists the saved reasons too");
});

test("RSA On Road Vehicles has the same bulk selection as RBP, through the shared popup and endpoint", () => {
  const page = src("components/OnRoadVehicles.tsx");
  assert.ok(!page.includes('role === "RBP"'), "bulk selection is not limited to RBP");
  for (const v of ['aria-label="Select all vehicles"', "aria-label={`Select PIF ${r.pifNumber}`}", "<BulkPaymentModal"]) assert.ok(page.includes(v), v);
  assert.ok(src("utils/bulkPayment.ts").includes("`/settlements/projects/${trackingVehicle}/daily`"), "same server endpoint and rules as one payment");
  // reasons go into the same saved fields as the individual form
  assert.deepEqual(bulkBody({ reason: "Toll", amount: "285", description: "", date: "2026-12-01" }, "k1").expenses, [{ optionKey: "TOLL", amount: "285" }]);
  assert.deepEqual(bulkBody({ reason: "Others", amount: "1200", description: " Lodge stay ", date: "2026-12-01" }, "k2").expenses, [{ optionKey: "OTHERS", amount: "1200", description: "Lodge stay" }]);
});
