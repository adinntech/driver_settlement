import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AllotmentDriverSection } from "../src/components/AllotmentDriver";
import { ClearanceHistory } from "../src/components/Clearance";
import { dataEntry } from "../src/utils/dataEntry";
import { emptyDriverAvailability, validateDriverAvailability } from "../src/utils/driverAvailability";
import { isBlankExtraKm } from "../src/utils/kmAllowance";
import { emptyAvailability, validateAvailability } from "../src/utils/vehicleAvailability";

test("the driver and vehicle forms are rebuilt when their page is left", () => {
  for (const p of ["drivers", "vehicles"])
    assert.match(readFileSync(new URL(`../src/app/rbp/${p}/edit/page.tsx`, import.meta.url), "utf8"), /<FreshOnLeave><Loader \/><\/FreshOnLeave>/);
});

test("Available From is checked on the form, as on the server, while dates are typed in", () => {
  const blank = { availableFromDate: "", availableFromTime: "" };
  const v = { ...emptyAvailability(), ...blank }, d = { ...emptyDriverAvailability(), ...blank };
  assert.deepEqual(validateAvailability(v, false), ["Available from date & time is required"]);
  assert.deepEqual(validateAvailability(v, true), [], "a draft may leave it blank");
  assert.deepEqual(validateDriverAvailability(d), ["Available from date & time is required"]);
  assert.deepEqual(validateAvailability({ ...v, availableFromDate: "2026-12-01" }, false), []);
  dataEntry.enabled = false;
  try {
    assert.deepEqual([validateAvailability(v, false), validateDriverAvailability(d)], [[], []], "production: the server uses the current time");
  } finally {
    dataEntry.enabled = true;
  }
});

test("Change Driver is not offered on an allotment RSA approved and not delivered yet", () => {
  const d = (locked: boolean) => ({ locked, allotment: { status: "ACTIVE" }, driver: { driverId: "a", active: true, driverNumber: "DR-1", driverName: "A" } }) as never;
  const html = (locked: boolean) => renderToStaticMarkup(<AllotmentDriverSection d={d(locked)} onChange={() => {}} />);
  assert.ok(html(false).includes(">Change Driver<"));
  assert.ok(!html(true).includes(">Change Driver<") && html(true).includes("can be changed after delivery"));
});

test("Allocation Updated rows say what changed; an extra KM of 0 is not listed", () => {
  const at = { vehicleNo: "TN1", driverId: "a", driverNumber: "DR-1", driverName: "Anbu" };
  const row = (to: object) => renderToStaticMarkup(<ClearanceHistory rows={[{ _id: "1", version: 1, action: "ALLOCATION_UPDATED", username: "RBP", role: "RBP", at: "2026-12-01T10:00:00Z", details: { from: at, to: { ...at, ...to } } } as never]} />);
  assert.ok(row({ vehicleNo: "TN2" }).includes("TN1 → TN2"));
  assert.ok(row({ driverId: "b", driverNumber: "DR-2", driverName: "Babu" }).includes("DR-1 Anbu → DR-2 Babu"));
  assert.deepEqual([isBlankExtraKm("extraKmAllotted", 0), isBlankExtraKm("extraKmAllotted", 20), isBlankExtraKm("kmAllotted", 0)], [true, false, false]);
});
