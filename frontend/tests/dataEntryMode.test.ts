import test from "node:test";
import assert from "node:assert/strict";
import { campaignBound, dataEntry } from "../src/utils/dataEntry";
import { startDateError } from "../src/utils/dates";
import { emptyDraft, validateDraft } from "../src/utils/budgetForm";
import { validatePaymentEntry } from "../src/utils/settlement";

test("data entry mode is on: past / future and out-of-campaign dates are accepted, ordering is not", () => {
  assert.equal(dataEntry.enabled, true);
  assert.equal(campaignBound("2026-01-01"), undefined);
  assert.equal(startDateError("2001-01-01", "Start date"), "");
  assert.equal(startDateError("2099-01-01", "Start date"), "");
  const bounds = { campaignFrom: "2026-01-01", campaignTo: "2026-01-31" };
  const dates = (onRoadDate: string, completionDate: string) =>
    validateDraft({ ...emptyDraft(bounds as never), onRoadDate, completionDate }, bounds).filter((m) => /date/i.test(m));
  assert.deepEqual(dates("2001-05-01", "2001-05-02"), []);
  assert.deepEqual(dates("2001-05-02", "2001-05-01"), ["Completion date cannot be before on road date"]);
  const entry = { paymentMode: "CASH", paymentDate: "2099-01-01", bankName: "", referenceNumber: "R1", referenceDate: "2099-01-01" };
  assert.deepEqual(validatePaymentEntry(entry, "2026-01-01", "2026-01-01"), {});
});
