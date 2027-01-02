import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { ExtendCampaignModal } from "../src/components/ExpiringCampaigns";
import { addAmount, canComplete, countdown, extensionErrors, nextDay, stageOf, stageText, stageTone, type ExtensionForm } from "../src/utils/campaignExtension";

const read = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const proof = { storage: "local", key: "k", name: "p.pdf", size: 5, mimeType: "application/pdf", url: "/p" } as unknown as ExtensionForm["proof"];
const base: ExtensionForm = { type: "CAMPAIGN_EXTENDED", billing: "FOC", bdId: "b", bdEmployeeCode: "", proof, reason: "", attachments: [], toDate: "2026-11-05" };

test("extension form: mandatory fields per type, and a date after the current end", () => {
  assert.deepEqual(extensionErrors(base, "2026-11-01", false), []);
  assert.deepEqual(extensionErrors(base, "2026-11-01", true), ["Employee code is required"]);
  assert.equal(extensionErrors({ ...base, billing: "", bdId: "", proof: null, toDate: "" }, "2026-11-01", false).length, 4);
  assert.equal(extensionErrors({ ...base, toDate: "2026-11-01" }, "2026-11-01", false).length, 1);
  const delay: ExtensionForm = { ...base, type: "VEHICLE_DELAY", billing: "", bdId: "", proof: null };
  assert.deepEqual(extensionErrors(delay, "2026-11-01", false), ["Delay reason is required"]);
  assert.deepEqual(extensionErrors({ ...delay, reason: "Night travel" }, "2026-11-01", false), []);
  assert.equal(extensionErrors({ ...base, type: "" }, "2026-11-01", false).length, 1);
});

test("time left: cards, colours and the 3 working hours countdown", () => {
  assert.deepEqual([5, 4, 3, 2, 1, 0].map((daysLeft) => stageTone(stageOf({ daysLeft })!)), ["green", "green", "yellow", "yellow", "red", "red"]);
  assert.deepEqual([stageOf({ daysLeft: 0 }), stageOf({ daysLeft: null }), stageOf({ daysLeft: 9 }), stageOf({ daysLeft: -1 })], [1, null, null, null]);
  assert.deepEqual([5, 2, 1, 0, -1, null].map((daysLeft) => canComplete({ daysLeft })), [false, false, true, true, true, false]);
  assert.deepEqual([stageText(0), stageText(1), stageText(4)], ["Ends today", "1 day left", "4 days left"]);
  const a = { at: "2027-01-04T10:00:00.000Z", from: "2027-01-04T07:00:00.000Z" };
  assert.equal(stageOf({ daysLeft: -2, autoComplete: a }), "HOURS");
  assert.deepEqual(countdown(a, Date.parse("2027-01-03T20:00:00Z")), { text: "03:00:00", waiting: true });
  assert.deepEqual(countdown(a, Date.parse("2027-01-04T07:00:01Z")), { text: "02:59:59", waiting: false });
  assert.equal(countdown(a, Date.parse("2027-01-04T11:00:00Z")).text, "00:00:00");
});

test("helpers: the day after, and adding an extra amount", () => {
  assert.equal(nextDay("2026-12-31"), "2027-01-01");
  assert.equal(addAmount("100.10", "0.20"), "100.3");
  assert.equal(addAmount("", "50"), "50");
  assert.equal(addAmount("700", ""), "700");
});

test("Campaign Extend is offered for Roadshow only; Vehicle Delay for both", () => {
  const html = (projectType: string) => renderToStaticMarkup(
    <AppRouterContext.Provider value={{} as never}>
      <ExtendCampaignModal row={{ trackingVehicle: "t", projectType, vehicleNo: "TN01", pifNumber: "P", campaignToDate: "2026-11-01" }} onClose={() => {}} onDone={() => {}} />
    </AppRouterContext.Provider>,
  );
  assert.ok(html("ROADSHOW").includes("Campaign Extend") && html("ROADSHOW").includes("Vehicle Delay"));
  assert.ok(!html("SIGNAGE").includes("Campaign Extend") && html("SIGNAGE").includes("Delay Reason"));
});

test("sidebar entries, and the On Road Extend is gone", () => {
  const nav = read("components/AppShell.tsx");
  assert.ok(nav.includes('"/rbp/expiring-campaigns", label: "Expiring Campaigns"') && nav.includes('"/rsom/vehicle-delays", label: "Vehicle Delay Approvals"'));
  assert.ok(!read("components/OnRoadActions.tsx").includes("Extend") && !read("components/AllotmentModals.tsx").includes("ExtendModal"));
});
