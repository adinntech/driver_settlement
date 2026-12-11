import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("On Road Vehicles offers Export Excel and the in-use total, with the table's column order in the file", () => {
  const page = read("../src/components/OnRoadVehicles.tsx");
  assert.match(page, /Export Excel/);
  assert.match(page, /Total Vehicles In Use: <strong>\{list\.data\.vehiclesInUse\}/);
  assert.match(page, /settlements\/on-road\/export/);
  const table = [...page.slice(page.indexOf("<thead>"), page.indexOf("</thead>")).matchAll(/<th>([^<{]+)<\/th>/g)].map((m) => m[1].trim()).filter(Boolean);
  const file = [...read("../../backend/src/services/onRoadExport.service.ts").matchAll(/header: "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(file, table);
});
