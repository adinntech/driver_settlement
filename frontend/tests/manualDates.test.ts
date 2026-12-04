import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import DateTimePicker from "../src/components/ui/DateTimePicker";
import { autoDate, dataEntry, withCurrentTimes } from "../src/utils/dataEntry";
import { emptyAllotForm, toAllotPayload, validateAllotForm } from "../src/utils/allotment";
import { emptyAvailability, emptyIssue, validateAvailability } from "../src/utils/vehicleAvailability";
import { emptyDriverAvailability, validateDriverAvailability } from "../src/utils/driverAvailability";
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

test("data entry mode: only the date is chosen; checks pass on a date alone and still require the date", () => {
  const picker = () => renderToStaticMarkup(createElement(DateTimePicker, { date: "2001-05-01", time: "", onChange: () => {}, label: "Delivery" }));
  assert.ok(!picker().includes("ui-datetime"));
  assert.match(picker(), /current time \(IST\) is added when you save/);
  const form = { ...emptyAllotForm(NOW), vehicleId: "v".repeat(24), allottedDate: "2001-05-01", nextAvailableDate: "2001-05-03" };
  assert.deepEqual(validateAllotForm(form), []);
  assert.deepEqual([form.allottedTime, form.nextAvailableTime], ["", ""]); // the form keeps the time blank: it is attached on saving
  assert.deepEqual([toAllotPayload(form, "P").allottedDate, toAllotPayload(form, "P").allottedTime], ["2001-05-01", ""]);
  assert.match(validateAllotForm({ ...form, allottedDate: "" })[0], /Allotment date/);
  assert.equal(withCurrentTimes({ eventDate: "2001-05-01", eventTime: "" }, new Date("2026-12-31T18:30:00Z")).eventTime, "00:00");
  assert.deepEqual(validateDriverAvailability({ ...emptyDriverAvailability(NOW), availableFromDate: "2001-05-01" }), []);
  assert.deepEqual(validateAvailability({ ...emptyAvailability(NOW), availableFromDate: "2001-05-01" }, false), []);
  dataEntry.enabled = false;
  try {
    assert.ok(picker().includes("ui-datetime")); // production keeps the date + time picker
    assert.equal(withCurrentTimes({ eventDate: "2001-05-01", eventTime: "" }).eventTime, "");
    assert.ok(validateAllotForm(form).length);
  } finally { dataEntry.enabled = true; }
});
