import test from "node:test";
import assert from "node:assert/strict";
import { dataEntry } from "../src/config/dataEntry.js";
import { validateTracking } from "../src/validators/tracking.validator.js";
import { validateDailyInput } from "../src/utils/settlement.js";

test("data entry mode is on: past / future and out-of-campaign dates are accepted, ordering is not", () => {
  assert.equal(dataEntry.enabled, true);
  const dated = (input: object) =>
    validateTracking("SIGNAGE", input).errors.filter((m) => /date/i.test(m));
  assert.deepEqual(dated({ date: "2099-01-01", fromDate: "2001-01-01", toDate: "2001-01-05" }), []);
  assert.deepEqual(dated({ date: "2001-01-01", fromDate: "2001-01-05", toDate: "2001-01-01" }), ["To date cannot be before from date"]);
  const daily = validateDailyInput({ fromDate: "2001-01-01", toDate: "2001-01-02" }, { campaignFrom: "2026-01-01", campaignTo: "2026-01-31" });
  assert.ok(!daily.errors.some((m) => /campaign/.test(m)));
});
