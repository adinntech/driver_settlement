import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import DriverAvailability from "../src/components/DriverAvailability";
import VehicleAvailability from "../src/components/VehicleAvailability";
import { validateDriverAvailability, toDriverAvailabilityPayload, fromDriverAvailability } from "../src/utils/driverAvailability";
import { validateAvailability, toAvailabilityPayload, fromAvailability, heldElsewhere } from "../src/utils/vehicleAvailability";

const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
const noop = () => {};

test("login: the workspace comes first, the role form only after it, and it is sent with the credentials", () => {
  const page = src("app/login/page.tsx");
  assert.ok(page.includes("{!area && (") && page.includes("{area && <section className={`lx-card"));
  assert.ok(page.indexOf('className="lx-spaces"') < page.indexOf('className="lx-roles"'));
  assert.ok(page.includes("await login(workspace, role,") && page.includes("if (!workspace || !role || missing"));
  assert.match(src("context/AuthContext.tsx"), /"POST", \{\s+workspace,\s+role,/);
});

test("login icons are the supplied PNG files, 3:2, loaded under the base path", () => {
  const page = src("app/login/page.tsx");
  for (const name of ["signage", "roadshow"]) {
    assert.ok(page.includes(`icon: "/login/${name}.png"`), name);
    const png = readFileSync(new URL(`../public/login/${name}.png`, import.meta.url));
    assert.equal(png.toString("latin1", 1, 4), "PNG");
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1536, 1024]);
  }
  assert.ok(page.includes("src={`${BASE_PATH}${w.icon}`}"));
});

// what the server sends for a shared vehicle / driver on a project of the other workspace
const held = { status: "IN_USE", project: { projectType: "ROADSHOW", projectName: "Roadshow workspace", trackingProject: null, trackupNumber: null, pifNumber: null } } as never;

test("a vehicle or driver held by the other workspace shows a notice instead of the status form and can still be saved", () => {
  const v = fromAvailability(held);
  const d = fromDriverAvailability(held);
  assert.ok(heldElsewhere(v) && heldElsewhere(d));
  for (const html of [renderToStaticMarkup(<VehicleAvailability value={v} onChange={noop} />), renderToStaticMarkup(<DriverAvailability value={d} onChange={noop} />)]) {
    assert.ok(html.includes('data-panel="held-elsewhere"') && html.includes("<strong>Roadshow</strong>"), html);
    assert.ok(!html.includes("<input") && !html.includes("<select"));
  }
  assert.deepEqual([validateAvailability(v, false), validateDriverAvailability(d)], [[], []]);
  assert.deepEqual([(toAvailabilityPayload(v) as { status: string }).status, (toDriverAvailabilityPayload(d) as { status: string }).status], ["IN_USE", "IN_USE"]);
});
