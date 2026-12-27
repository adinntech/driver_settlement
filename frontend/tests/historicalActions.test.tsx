import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Both pages load their data through hooks, so their wiring is checked in the source.
const read = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("Vehicle Allotment offers only Allot Vehicle and Assign Driver; the four change actions live on On Road Vehicles", () => {
  const page = read("app/rbp/vehicles/allotment/page.tsx");
  for (const t of ["Change Vehicle", "Change Driver", ">Extend<", ">Release<", "ChangeModal", "ExtendModal", "ReleaseModal"]) assert.ok(!page.includes(t), t);
  for (const kind of ['kind: "allot"', 'kind: "assignDriver"']) assert.ok(page.includes(kind), kind);
  const onRoad = read("components/OnRoadActions.tsx");
  for (const t of ["Change Vehicle", ">Extend<", "Release Vehicle", "Change Driver"]) assert.ok(onRoad.includes(t), t);
  // a HISTORICAL record is never extended; corrections exist only in data entry mode
  assert.ok(onRoad.includes("live && !historical && <button"));
  assert.equal(onRoad.split("(!historical || dataEntry.enabled)").length - 1, 2);
  // the vehicle number and driver name open it, for RBP only
  const list = read("components/OnRoadVehicles.tsx");
  assert.ok(list.includes('kind: "vehicle"') && list.includes('kind: "driver"') && list.includes('role !== "RSA"'));
});

test("the On Road popup keeps a historical record's driver, so Change Driver is offered", () => {
  // the server reports active: false for it, as a historical record holds no driver
  assert.ok(read("components/OnRoadActions.tsx").includes('d.driver && (d.driver.active || a.status === "HISTORICAL") ?'));
});

test("a historical driver change does not edit the driver's bank details", () => {
  assert.ok(read("components/AllotmentModals.tsx").includes("{d && !target.historical && <DriverBankSection"));
});

test("a rejected allocation offers Change Vehicle and Change Driver on its own page", () => {
  const actions = read("components/ClearanceActions.tsx");
  for (const t of [">Change Vehicle<", '"Change Driver" : "Assign Driver"', "<CorrectAllotment"]) assert.ok(actions.includes(t), t);
  const forms = read("components/CorrectAllotment.tsx");
  for (const t of ["<ChangeModal", "<ChangeDriverModal", "<AssignDriverModal"]) assert.ok(forms.includes(t), t);
});

// Every table with a Trackup column has Project Code immediately before it.
const TABLES: [string, number][] = [
  ["app/rsop/page.tsx", 3], ["app/rsop/new/page.tsx", 1], ["app/rsom/page.tsx", 1], ["app/rbp/vehicles/page.tsx", 1], ["app/rbp/vehicles/allotment/page.tsx", 1],
  ["app/rbp/vehicles/allotment-history/page.tsx", 1], ["components/BulkPaymentModal.tsx", 1], ["components/OnRoadVehicles.tsx", 1], ["components/settlement/PaymentForms.tsx", 1],
];

test("Project Code header sits immediately before every Trackup header", () => {
  for (const [file, count] of TABLES) {
    const page = read(file);
    const trackup = page.match(/<th>[^<]*Trackup[^<]*<\/th>/g) ?? [];
    assert.equal(trackup.length, count, file);
    assert.equal((page.match(/<th>Project Code<\/th>\s*<th>[^<]*Trackup[^<]*<\/th>/g) ?? []).length, count, file);
    assert.ok((page.match(/projectCode/g) ?? []).length >= count, file); // each column has its cell
  }
});
