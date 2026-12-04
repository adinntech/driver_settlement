/* eslint-disable @typescript-eslint/no-explicit-any */
import test from "node:test";
import assert from "node:assert/strict";
import { dataEntry } from "../src/config/dataEntry.js";
import { businessAt, fillCurrentTimes } from "../src/utils/businessDate.js";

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

test("data entry mode: a chosen date gets the current IST time at the moment of saving, across the date boundary", () => {
  const at = (iso: string) => {
    const b: any = { eventDate: "2001-05-01", availability: { availableFromDate: "2099-12-31", issue: { reportedDate: "2001-02-28" } } };
    fillCurrentTimes(b, new Date(iso));
    assert.deepEqual([b.eventDate, b.availability.availableFromDate], ["2001-05-01", "2099-12-31"]); // chosen dates never move
    return [b.eventTime, b.availability.availableFromTime, b.availability.issue.reportedTime];
  };
  assert.deepEqual(at("2026-12-31T18:29:59Z"), ["23:59", "23:59", "23:59"]);
  assert.deepEqual(at("2026-12-31T18:30:00Z"), ["00:00", "00:00", "00:00"]); // IST midnight
  assert.deepEqual(at("2026-12-04T04:45:00Z"), ["10:15", "10:15", "10:15"]); // taken on each call, not kept
  const kept: any = { allottedDate: "2001-05-01", allottedTime: "07:45", nextAvailableDate: "", nextAvailableTime: "" };
  fillCurrentTimes(kept);
  assert.deepEqual(kept, { allottedDate: "2001-05-01", allottedTime: "07:45", nextAvailableDate: "", nextAvailableTime: "" });
  const missing: any = { eventTime: "10:00" };
  fillCurrentTimes(missing);
  assert.deepEqual(missing, { eventTime: "10:00" }); // a date is never filled in
  assert.throws(() => businessAt(missing, "Approval"), /Approval date and time are required/);
  const before = Date.now() - 60_000;
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const on = businessAt({ eventDate: today, eventTime: "" }, "Approval")!;
  assert.ok(+on >= before && +on <= Date.now() + 60_000);
});

test("production mode: times are never attached", () => {
  dataEntry.enabled = false;
  try {
    const b = { eventDate: "2001-05-01" };
    fillCurrentTimes(b);
    assert.deepEqual(b, { eventDate: "2001-05-01" });
  } finally { dataEntry.enabled = true; }
});
