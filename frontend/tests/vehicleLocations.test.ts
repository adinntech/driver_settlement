import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { effectiveLocations, vehicleLocationErrors, vehicleNames } from "../src/utils/vehicleLocations";

const read = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("every vehicle starts on the request's location and keeps its own choice", () => {
  assert.deepEqual(effectiveLocations(3, [undefined, "Madurai"], "Chennai"), ["Chennai", "Madurai", "Chennai"]);
  assert.deepEqual(effectiveLocations(0, [], "Chennai"), []);
});

test("a Roadshow choice that left the reporting locations falls back to the default", () => {
  assert.deepEqual(effectiveLocations(2, ["Salem", "Madurai"], "Chennai", ["Chennai", "Madurai"]), ["Chennai", "Madurai"]);
});

test("a vehicle without a location is named in the error", () => {
  assert.deepEqual(vehicleLocationErrors(["Chennai", " ", "Salem"]), ["Vehicle 2: reporting location is required"]);
  assert.deepEqual(vehicleLocationErrors(effectiveLocations(2, [], "")), ["Vehicle 1: reporting location is required", "Vehicle 2: reporting location is required"]);
});

test("one name per vehicle, in the server's order", () => {
  assert.deepEqual(vehicleNames([{ code: "A", name: "A-type", quantity: 2 }, { code: "B", name: "B-type", quantity: 1 }]), ["A-type", "A-type", "B-type"]);
});

test("both request forms send the per-vehicle list; budget To follows the vehicle; On Road has the column after Client", () => {
  const form = read("app/rsop/new/page.tsx");
  assert.equal((form.match(/vehicleLocations: vLocs/g) ?? []).length, 2);
  assert.equal((form.match(/<VehicleLocations /g) ?? []).length, 2);
  assert.equal((form.match(/vehicleLocationErrors\(vLocs\)/g) ?? []).length, 2);
  const budget = read("app/rbp/budget/page.tsx");
  assert.ok(budget.includes("readOnly={!!context.toLocation}") && budget.includes("toLocation: context.toLocation"));
  assert.ok(read("components/OnRoadVehicles.tsx").includes("<th>Client</th><th>To Location</th><th>Vertical</th>"));
});
