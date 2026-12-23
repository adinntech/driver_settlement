import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("On Road Vehicles: Halt becomes Resume Campaign in the (sticky) action column, RBP only, never for historical or settled rows", () => {
  const list = read("components/OnRoadVehicles.tsx");
  assert.ok(list.includes('table className="table sticky-act"'));
  const cell = list.slice(list.indexOf('<div className="inline row-actions onroad-act">'));
  assert.ok(cell.indexOf(">Halt<") > 0 && cell.indexOf(">Resume Campaign<") > 0 && cell.indexOf("+ Daily Vehicle Payment") < cell.indexOf(">Halt<"));
  assert.ok(list.includes('canAct && !r.historical && !r.finalSettlement && (r.campaignState === "HALTED"'));
  assert.ok(list.includes("HaltModal") && list.includes("ResumeModal"));
});

test("Halt form asks reason (required), halt date (required), expected resume date and remarks; resume asks same / new driver and the salary decision", () => {
  const src = read("components/CampaignHalt.tsx");
  for (const t of ['label="Halt Reason" req', 'label="Halt Date" req', 'label="Expected Resume Date"', 'label="Remarks"', "Same driver", "Assign a new driver", "Yes, include salary for the halted days", "No, exclude salary for the halted days", "salaryIncluded"]) assert.ok(src.includes(t), t);
  // the endpoints exist on the backend router (vehicle-allotments mount): POST :id/halt, POST :id/resume, GET :id/campaign
  assert.ok(src.includes("/vehicle-allotments/${row.allotment}/halt`") && src.includes("/vehicle-allotments/${row.allotment}/resume`") && src.includes("/vehicle-allotments/${row.allotment}/campaign`"));
  const routes = readFileSync(new URL("../../backend/src/routes/allotment.routes.ts", import.meta.url), "utf8");
  for (const r of ['router.post("/:id/halt"', 'router.post("/:id/resume"', 'router.get("/:id/campaign"']) assert.ok(routes.includes(r), r);
  assert.ok(readFileSync(new URL("../../backend/src/routes/index.ts", import.meta.url), "utf8").includes("/vehicle-allotments"));
});

test("the new-driver branch reuses Change Driver; the vehicle popup shows status and the timeline", () => {
  const modals = read("components/AllotmentModals.tsx");
  assert.ok(modals.includes("resume?: boolean") && modals.includes('option: "NEW"') && modals.includes("{!resume && <Field"));
  const pop = read("components/OnRoadActions.tsx");
  for (const t of ["CampaignTimeline", "Campaign Status", "Campaign History", "live && !halted"]) assert.ok(pop.includes(t), t);
});
