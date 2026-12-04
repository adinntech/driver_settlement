import test from "node:test";
import assert from "node:assert/strict";
import { dataEntry } from "../src/config/dataEntry.js";
import { businessAt } from "../src/utils/businessDate.js";

test("data entry mode: an action date is required and never replaced by server time", () => {
  assert.equal(dataEntry.enabled, true);
  assert.throws(() => businessAt({}, "Approval"), /Approval date and time are required/);
  assert.equal(businessAt({ eventDate: "2001-05-01", eventTime: "10:30" }, "Approval")?.toISOString(), "2001-05-01T05:00:00.000Z");
  assert.equal(businessAt({ eventDate: "2099-05-01", eventTime: "00:00" }, "Approval")?.toISOString(), "2099-04-30T18:30:00.000Z");
});

test("production mode: no action date is read so the system time applies", () => {
  dataEntry.enabled = false;
  try {
    assert.equal(businessAt({ eventDate: "2001-05-01", eventTime: "10:30" }, "Approval"), undefined);
  } finally { dataEntry.enabled = true; }
});
