import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { DriverHistoryList } from "../src/components/DriverDetails";
import { detailVersions } from "../src/utils/history";

const row = (_id: string, action: string, createdAt: string, field = "model", username = "RBP") => ({ _id, action, username, createdAt: `2026-12-01T10:${createdAt}Z`, changes: [{ field, from: "a", to: "b" }] });

test("driver / vehicle edits are numbered from the original; one save is one version, availability moves are none", () => {
  const v = detailVersions([
    row("6", "BANK_UPDATED", "09:00.000", "bankName", "RSA"),
    row("5", "MAINTENANCE_UPDATED", "05:00.004"), row("4", "FC_UPDATED", "05:00.002"), row("3", "UPDATED", "05:00.000"),
    row("2", "PROJECT_ASSIGNED", "02:00.000"), row("1", "CREATED", "00:00.000"),
  ]);
  assert.deepEqual([...v.of], [["1", 1], ["3", 2], ["4", 2], ["5", 2], ["6", 3]]);
  assert.equal(v.latest, 3);
  assert.deepEqual([...detailVersions([row("8", "STATUS_CHANGED", "01:00.000", "availabilityStatus"), row("9", "STATUS_CHANGED", "02:00.000", "status")]).of], [["9", 2]], "creation not recorded; an availability move is no edit");
  assert.deepEqual([...detailVersions([row("1", "DRAFT_SAVED", "00:00.000"), row("2", "DRAFT_CONVERTED", "01:00.000")]).of], [["1", 1], ["2", 2]], "a vehicle that started as a draft");
  assert.equal(detailVersions([]).of.size, 0);
});

test("the driver history shows the version with who, when and what changed", () => {
  const html = renderToStaticMarkup(<DriverHistoryList rows={[row("1", "CREATED", "00:00.000"), row("2", "UPDATED", "05:00.000", "salary")]} />);
  assert.match(html, /Version 2<\/strong> <span class="badge badge-created">Current.*Driver Updated.*Salary.*Version 1<\/strong> <span class="badge">Previous/);
});
