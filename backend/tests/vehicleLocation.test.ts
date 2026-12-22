import test from "node:test";
import assert from "node:assert/strict";
import { validateTracking } from "../src/validators/tracking.validator.js";
import { buildContext } from "../src/services/budget.service.js";
import { projectFromTracking } from "../src/services/availability.service.js";
import { vehicleLocation, vehicleLocationText } from "../src/utils/vehicleLocation.js";

const types = [{ code: "A", name: "Centre Portion Without Roof", quantity: 2 }, { code: "B", name: "Centre Portion With Roof", quantity: 1 }];
const road = (extra: Record<string, unknown> = {}) => ({
  projectCode: "12345678", client: "ACME", billingName: "ACME", numberOfVans: 3, vehicleTypes: types, startDate: "2099-01-05", endDate: "2099-01-20", reportingDate: "2099-01-06",
  sundayHalt: "NO", reportingLocations: ["Chennai", "Madurai"], ...extra,
});
const sign = (extra: Record<string, unknown> = {}) => ({
  projectCode: "12345678", client: "ACME", numberOfVehicles: 3, vehicleTypes: types, location: "Chennai", date: "2020-01-01", fromDate: "2099-01-05", toDate: "2099-01-20", ...extra,
});
const opts = { allowPastStart: true };
const mine = (r: { errors: string[] }) => r.errors.filter((e) => /location/i.test(e));

test("each vehicle keeps its own reporting location; the project's locations are derived from them (Roadshow)", () => {
  const r = validateTracking("ROADSHOW", road({ vehicleLocations: ["Chennai", "Madurai", "Chennai"] }), opts);
  assert.deepEqual(mine(r), []);
  assert.deepEqual(r.vehicleLocations, ["Chennai", "Madurai", "Chennai"]);
  assert.deepEqual(r.details.reportingLocations, ["Chennai", "Madurai"]);
  assert.equal("vehicleLocations" in r.details, false); // belongs to the vehicles, not the project details
});

test("each vehicle keeps its own reporting location (Signage)", () => {
  const r = validateTracking("SIGNAGE", sign({ vehicleLocations: ["Chennai", "Salem", "Salem"] }), opts);
  assert.deepEqual(mine(r), []);
  assert.deepEqual(r.vehicleLocations, ["Chennai", "Salem", "Salem"]);
  assert.equal(r.details.location, "Chennai, Salem");
});

test("every vehicle needs a location: blank, short list and missing list with several locations are refused", () => {
  assert.match(mine(validateTracking("SIGNAGE", sign({ vehicleLocations: ["Chennai", "", "Salem"] }), opts)).join(), /Vehicle 2: reporting location is required/);
  assert.match(mine(validateTracking("ROADSHOW", road({ vehicleLocations: ["Chennai"] }), opts)).join(), /every vehicle/);
  assert.match(mine(validateTracking("ROADSHOW", road(), opts)).join(), /every vehicle/); // two locations, no mapping: ambiguous
  const single = validateTracking("ROADSHOW", road({ reportingLocations: ["Chennai"] }), opts); // one location: all vehicles share it
  assert.deepEqual(single.vehicleLocations, ["Chennai", "Chennai", "Chennai"]);
  assert.deepEqual(mine(validateTracking("SIGNAGE", sign(), opts)), []);
});

test("budget context: To is this vehicle's own location, never the project's other locations", () => {
  const project = { projectType: "ROADSHOW", clientName: "ACME", details: { reportingLocations: ["Chennai", "Madurai"], startDate: "2099-01-05", endDate: "2099-01-20" } };
  const v = (reportingLocation?: string) => ({ trackupNumber: "1", pifNumber: "P1", vehicleIndex: 1, reportingLocation });
  assert.equal(buildContext(project, v("Madurai")).toLocation, "Madurai");
  assert.equal(buildContext(project, v("Madurai")).location, "Madurai");
  assert.equal(buildContext(project, v()).toLocation, null); // older vehicle: nothing is forced
  assert.equal(buildContext(project, v()).location, "Chennai, Madurai"); // and the project text is shown as before
});

test("older vehicles get a location only when the project has exactly one", () => {
  const two = { projectType: "ROADSHOW", details: { reportingLocations: ["Chennai", "Madurai"] } };
  const one = { projectType: "SIGNAGE", details: { location: "Salem" } };
  assert.equal(vehicleLocation({}, two), null);
  assert.equal(vehicleLocation({}, one), "Salem");
  assert.equal(vehicleLocation({ reportingLocation: "Madurai" }, two), "Madurai");
  assert.equal(vehicleLocationText({}, two), "Chennai, Madurai");
  // availability / allotment shows the vehicle's own location
  assert.equal(projectFromTracking({ _id: "1", trackupNumber: "1", pifNumber: "P", reportingLocation: "Madurai" }, { _id: "2", projectType: "ROADSHOW", clientName: "A", details: two.details }).location, "Madurai");
});
