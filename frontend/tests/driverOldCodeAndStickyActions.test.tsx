import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import DriverFormView from "../src/components/DriverFormView";
import VehiclePicker from "../src/components/VehiclePicker";
import { emptyDriverForm, fromDriver, sanitizeOldCode, toDriverPayload, validateDriverForm } from "../src/utils/driverForm";

const noop = () => {};
const src = (p: string) => fs.readFileSync(path.join(__dirname, "..", "src", p), "utf8");

test("Driver Add form has an optional Old Driver Code that is sent, restored and sanitised", () => {
  const f = { ...emptyDriverForm(), driverName: "Murugan K", driverType: "COMPANY_DRIVER" as const, mobile: "9876543210" };
  const html = renderToStaticMarkup(<DriverFormView value={f} onChange={noop} driverNumber={null} isEdit={false} onSave={noop} onClose={noop} />);
  assert.ok(html.includes('aria-label="Old Driver Code"'));
  assert.deepEqual(validateDriverForm({ ...f, availability: { ...f.availability, availableFromDate: "2026-12-01" } }), [], "blank Old Driver Code is allowed");
  assert.equal(toDriverPayload({ ...f, oldDriverCode: " OLD-1021 " }, false).oldDriverCode, "OLD-1021");
  assert.equal(fromDriver({ oldDriverCode: "OLD-7" }).oldDriverCode, "OLD-7");
  assert.equal(fromDriver({}).oldDriverCode, "");
  assert.equal(sanitizeOldCode("old<1>#021"), "OLD1021");
});

test("vehicle picker no longer filters or words itself by vehicle type", () => {
  const code = src("components/VehiclePicker.tsx");
  assert.ok(!/pif=|vehicleType|pifNumber/.test(code));
  const html = renderToStaticMarkup(<VehiclePicker value={null} onPick={noop} onClear={noop} />);
  assert.ok(html.includes("Available Now vehicles only"));
});

test("vehicle form file no longer has a Type field", () => {
  assert.ok(!/label="Type"/.test(src("app/rbp/vehicles/edit/page.tsx")));
});

// Tables whose last column holds row actions stay pinned to the right while the other columns scroll underneath.
const STICKY_TABLES = [
  "app/rbp/vehicles/allotment/page.tsx", "app/rbp/vehicles/allotment-history/page.tsx", "app/rbp/vehicles/page.tsx", "app/rsom/page.tsx", "app/rsop/page.tsx",
  "components/Reports.tsx", "components/DriverList.tsx", "components/Monitoring.tsx", "components/OnRoadVehicles.tsx", "components/RsaPayment.tsx",
  "components/DriverAdvance.tsx", "components/Clearance.tsx", "components/RsaDashboard.tsx", "components/RsaHistory.tsx", "components/settlement/PaymentQueue.tsx",
];

test("every action table is marked sticky-act", () => {
  for (const f of STICKY_TABLES) assert.ok(src(f).includes("sticky-act"), f);
});

test("sticky-act CSS pins the last column, header above body, with an opaque background", () => {
  const css = src("app/globals.css");
  assert.match(css, /\.table\.sticky-act th:last-child, \.table\.sticky-act td:last-child \{[^}]*position: sticky; right: 0;/);
  assert.match(css, /\.table\.sticky-act td:last-child \{[^}]*background: var\(--surface\)/);
  assert.match(css, /\.table\.sticky-act th:last-child \{ z-index: 4; \}/);
});
