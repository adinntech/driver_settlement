import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Both pages load their data through hooks, so their wiring is checked in the source.
const read = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("a HISTORICAL row offers Change Vehicle, Change Driver and Release, never Extend or Assign Driver", () => {
  const page = read("app/rbp/vehicles/allotment/page.tsx");
  const block = page.slice(page.indexOf("{p.allotment?.historical ? ("), page.indexOf(") : p.allotment ? ("));
  for (const kind of ['kind: "change"', 'kind: "changeDriver"', 'kind: "release"']) assert.ok(block.includes(kind), kind);
  for (const kind of ['kind: "extend"', 'kind: "assignDriver"']) assert.ok(!block.includes(kind), kind);
  // corrections exist only in data entry mode
  assert.equal(block.split("{dataEntry.enabled && ").length - 1, 2);
});

test("a historical driver change does not edit the driver's bank details", () => {
  assert.ok(read("components/AllotmentModals.tsx").includes("{d && !target.historical && <DriverBankSection"));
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
