import test from "node:test";
import assert from "node:assert/strict";
import { missingReferences, type DailyReference } from "../src/utils/settlement";

test("only daily payments without a UTR / Payment Reference are counted as missing", () => {
  const row = (_id: string, reference: string | null) => ({ _id, reference }) as DailyReference;
  assert.deepEqual(missingReferences([row("a", "UTR1"), row("b", null), row("c", "")]).map((r) => r._id), ["b", "c"]);
  assert.deepEqual(missingReferences(undefined), []);
});
