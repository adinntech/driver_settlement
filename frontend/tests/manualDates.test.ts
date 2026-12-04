import test from "node:test";
import assert from "node:assert/strict";
import { autoDate, dataEntry } from "../src/utils/dataEntry";
import { emptyAllotForm } from "../src/utils/allotment";
import { emptyAvailability, emptyIssue } from "../src/utils/vehicleAvailability";
import { emptyDriverAvailability } from "../src/utils/driverAvailability";
import { emptyForm } from "../src/utils/vehicleForm";
import { bulkBody } from "../src/utils/bulkPayment";

const NOW = new Date("2026-11-24T06:30:00Z");
const defaults = () => {
  const a = emptyAllotForm(NOW);
  return [a.allottedDate, a.allottedTime, emptyIssue(NOW).reportedDate, emptyIssue(NOW).reportedTime, emptyAvailability(NOW).availableFromDate,
    emptyDriverAvailability(NOW).notAvailable.fromDate, emptyDriverAvailability(NOW).availableFromDate, emptyForm(NOW).purchaseDate];
};
const fuel = () => bulkBody({ reason: "Fuel", amount: "100", description: "", date: "2001-05-01" }, "k") as { dieselEntries: { date?: string }[] };

test("data entry mode: business dates start blank; production mode restores the clock defaults", () => {
  assert.equal(dataEntry.enabled, true);
  assert.equal(autoDate("2026-11-24"), "");
  assert.deepEqual(defaults().filter(Boolean), []);
  assert.equal(fuel().dieselEntries[0].date, "2001-05-01");
  dataEntry.enabled = false;
  try {
    assert.ok(defaults().every(Boolean), JSON.stringify(defaults()));
    assert.equal(fuel().dieselEntries[0].date, undefined);
  } finally { dataEntry.enabled = true; }
});
