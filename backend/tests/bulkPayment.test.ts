// Bulk Payment posts these bodies to the existing daily endpoint: the server's own validator must accept each reason.
import test from "node:test";
import assert from "node:assert/strict";
import { dailyData, validateDailyInput } from "../src/utils/settlement.js";
import { bulkBody, BULK_REASONS } from "../../frontend/src/utils/bulkPayment.js";

test("every bulk reason is a valid daily payment of exactly that amount", () => {
  for (const reason of BULK_REASONS) {
    const v = validateDailyInput(bulkBody({ reason, amount: "250.50", date: "2026-11-27", description: "Parking" }, "bulk-batch1-0123456789abcdef01234567"));
    assert.deepEqual(v.errors, [], reason);
    assert.equal(dailyData(v.data!).totalPayable, 250.5, reason);
  }
});

test("bulk payment bill: optional in data entry mode, required (except Food) in production mode", async () => {
  const { dailyProof } = await import("../src/services/settlement.service.js");
  const { dataEntry } = await import("../src/config/dataEntry.js");
  const was = dataEntry.enabled;
  const fuel = dailyData(validateDailyInput(bulkBody({ reason: "Fuel", amount: "100", date: "2026-11-27", description: "Diesel" }, "bulk-batch1-0123456789abcdef01234567")).data!);
  const food = dailyData(validateDailyInput(bulkBody({ reason: "Food", amount: "100", date: "2026-11-27", description: "" }, "bulk-batch1-0123456789abcdef01234568")).data!);
  try {
    dataEntry.enabled = true;
    assert.doesNotThrow(() => dailyProof({ bulk: true, remark: "Diesel" }, fuel));
    assert.throws(() => dailyProof({ bulk: true }, fuel), /Reason is required/); // the reason stays required
    dataEntry.enabled = false;
    assert.throws(() => dailyProof({ bulk: true, remark: "Diesel" }, fuel), /attachment/i);
    assert.doesNotThrow(() => dailyProof({ bulk: true }, food));
  } finally {
    dataEntry.enabled = was;
  }
});
