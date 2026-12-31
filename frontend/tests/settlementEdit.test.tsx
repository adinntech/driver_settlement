import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import VersionHistory from "../src/components/settlement/VersionHistory";
import { actionsFor, versionChanges, type SettlementVersion } from "../src/utils/settlement";

const final = { status: "PENDING", approver: "RSO", category: "FINAL" } as const;

test("Edit is offered to RBP and RSA on any payment pending approval, never after a decision; RSO only decides", () => {
  for (const role of ["RBP", "RSA"]) assert.equal(actionsFor(role, final).canEdit, true, role);
  for (const status of ["APPROVED", "COMPLETED", "REJECTED"] as const)
    for (const role of ["RBP", "RSA", "RSO"]) assert.equal(actionsFor(role, { ...final, status }).canEdit, false, `${role} ${status}`);
  for (const role of ["RSO", "RSOM", "RSOP"]) assert.equal(actionsFor(role, final).canEdit, false, role);
  assert.equal(actionsFor("RSO", final).canDecide, true);
  assert.equal(actionsFor("RSA", final).canDecide, false);
  const daily = { status: "PENDING", approver: "RSOM", category: "DAILY" } as const;
  for (const role of ["RBP", "RSA"]) {
    assert.equal(actionsFor(role, daily).canEdit, true, role);
    assert.equal(actionsFor(role, { ...daily, status: "APPROVED" }).canEdit, false, role);
  }
  assert.equal(actionsFor("RSOM", daily).canEdit, false);
});

const data = (damage: number, net: number) => ({ deductions: { vehicleDamage: damage }, netAmount: net, expenses: [] });
const version = (n: number, over: Partial<SettlementVersion>): SettlementVersion => ({ version: n, action: "EDITED", username: "asha", role: "RSA", reason: null, amount: null, businessOn: null, createdAt: "2026-12-04T05:00:00.000Z", data: data(0, 1000), ...over });

test("version history marks the current version and shows who changed what and why", () => {
  assert.deepEqual(versionChanges(data(0, 1000), data(100, 900)), [{ field: "Vehicle Damage Deduction", before: "0", after: "100" }, { field: "Net Amount", before: "1000", after: "900" }]);
  const html = renderToStaticMarkup(<VersionHistory current={2} versions={[version(1, { action: "SUBMITTED", username: "ravi", role: "RBP" }), version(2, { reason: "Scratch found", data: data(100, 900) })]} />);
  assert.ok(html.indexOf("Version 2<") < html.indexOf("Version 1<"), "newest first");
  assert.equal(html.split(">Current<").length, 2);
  assert.equal(html.split(">Previous</span>").length, 2);
  const text = html.replace(/<!-- -->/g, "");
  for (const s of ["Edited by asha (RSA)", "Original settlement, submitted by ravi (RBP)", "Reason: Scratch found", "Vehicle Damage Deduction"]) assert.ok(text.includes(s), s);
});
