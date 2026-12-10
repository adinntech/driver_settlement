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

test("RSOP project list: Trackup Number sits immediately before Project Code, in the header and the rows", () => {
  const page = read("app/rsop/page.tsx");
  assert.match(page, /<th>Trackup Number<\/th>\n\s*<th>Project Code<\/th>/);
  assert.match(page, /\{trackups \? [^\n]*"muted">—<\/span>\}<\/td>\n\s*<td>\{g\.projectCode \?/);
});
