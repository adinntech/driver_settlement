import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { CampaignTimeline, FilterBar, OutstandingPanel } from "../src/components/Monitoring";
import { ToastProvider } from "../src/context/ToastContext";
import { emptyMonitoringFilters, filterError, monitoringQuery, outstandingDownload, type Outstanding, type TimelineEntry } from "../src/utils/monitoring";

const payment = (id: string) => ({
  _id: id, paymentNumber: `PAY-${id}`, category: "DAILY" as const, status: "PENDING" as const, amount: 200, fromDate: "2026-01-02", toDate: "2026-01-02",
  vehicleNo: "TN01", submittedDate: "2026-01-02", approvedDate: null, paymentDate: null,
});
const entry = (ids: string[]): TimelineEntry => ({
  trackingVehicle: "tv", projectName: "Alpha", clientName: null, projectType: "SIGNAGE", trackupNumber: null, pifNumber: "PIF-1", jsNumber: null,
  startDate: "2026-01-01", endDate: null, campaignStatus: "ONGOING", vehicles: [], payments: ids.map(payment),
});

test("filters become the query; empty ones are left out", () => {
  assert.equal(monitoringQuery(emptyMonitoringFilters()), "");
  assert.equal(monitoringQuery({ from: "2026-01-01", to: "", vehicle: "v1", vehicleNo: "TN01" }, { q: "", page: 2 }), "from=2026-01-01&vehicle=v1&page=2");
  assert.ok(filterError({ ...emptyMonitoringFilters(), from: "2026-02-01", to: "2026-01-01" }));
});

test("campaign titles are plain headings; each payment card still opens the existing detail view", () => {
  const out = renderToStaticMarkup(<CampaignTimeline entries={[entry(["a", "b"])]} onOpen={() => {}} />);
  assert.ok(out.includes('<h3 class="mon-title">Alpha</h3>'));
  assert.equal(out.match(/<button/g)?.length, 2, "only the two payment cards are clickable");
  const src = readFileSync(new URL("../src/components/Monitoring.tsx", import.meta.url), "utf8");
  assert.ok(src.includes("onClick={() => onOpen(p._id)}") && src.includes("<PaymentDetailModal id={payment}"), "the existing payment detail view is reused");
});

test("filters apply on change: no Apply button, a reset icon with a tooltip, one shared bar on both screens", () => {
  const bar = (f: ReturnType<typeof emptyMonitoringFilters>) => renderToStaticMarkup(<ToastProvider><FilterBar applied={f} onApply={() => {}} /></ToastProvider>);
  const none = bar(emptyMonitoringFilters()), some = bar({ from: "2026-01-01", to: "", vehicle: "v1", vehicleNo: "TN01" });
  assert.ok(!none.includes(">Apply<") && none.includes('title="No filters applied"') && /class="mon-reset"[^>]*disabled/.test(none));
  assert.ok(some.includes('title="Clear 2 filters"') && some.includes("01-Jan-2026") && some.includes('value="TN01"'));
  const src = readFileSync(new URL("../src/components/Monitoring.tsx", import.meta.url), "utf8");
  assert.equal(src.match(/<FilterBar /g)?.length, 2);
});

test("timeline copes with missing data", () => {
  const out = renderToStaticMarkup(<CampaignTimeline entries={[entry([])]} onOpen={() => {}} />);
  assert.ok(out.includes("Alpha") && out.includes("<dt>PIF No</dt><dd>PIF-1</dd>") && out.includes("No payment records") && out.includes("Ongoing"));
});

test("outstanding panel: compact until expanded; records split by the filters", () => {
  const record = (id: string, inFilters: boolean) => ({ ...payment(id), projectName: "Alpha", clientName: null, outstandingAmount: 200, paidAmount: 0, remainingAmount: 200, inFilters });
  const data: Outstanding = { count: 2, amount: 400, byStatus: [{ status: "PENDING", count: 2, amount: 400 }], inFilters: { count: 1, amount: 200 }, outsideFilters: { count: 1, amount: 200 }, records: [record("a", true), record("b", false)] };
  const html = (open: boolean) => renderToStaticMarkup(<OutstandingPanel data={data} filtered initiallyOpen={open} onOpen={() => {}} />);
  assert.ok(html(false).includes("₹400") && html(false).includes("Show details") && !html(false).includes("PAY-a"));
  assert.ok(html(true).includes("PAY-a") && html(true).includes("PAY-b") && html(true).includes("Outside selected filters (other periods / vehicles)"));
  const none = renderToStaticMarkup(<OutstandingPanel data={{ ...data, count: 0, amount: 0, byStatus: [], records: [] }} filtered={false} onOpen={() => {}} />);
  assert.ok(none.includes("Nothing is awaiting") && !none.includes("Show details"));
});

test("Monitoring is in the RSA sidebar only", () => {
  const src = readFileSync(new URL("../src/components/AppShell.tsx", import.meta.url), "utf8");
  assert.equal(src.split('"/rsa/monitoring"').length, 2);
});

test("export: applied filters go to the server; the individual export is offered while the panel is collapsed", () => {
  const f = { from: "2026-01-01", to: "", vehicle: "v1", vehicleNo: "TN01" };
  const all = outstandingDownload(f, { q: " mani " }), one = outstandingDownload(f, { driver: { id: "d1", number: "DR-1234" } });
  assert.equal(all.path, "/monitoring/export?from=2026-01-01&vehicle=v1&q=mani");
  assert.equal(outstandingDownload(emptyMonitoringFilters()).path, "/monitoring/export");
  assert.equal(one.path, "/monitoring/drivers/d1/export?from=2026-01-01&vehicle=v1");
  assert.match(all.filename, /^Monitoring_Outstanding_All_Drivers_\d{4}-\d{2}-\d{2}\.xlsx$/);
  assert.match(one.filename, /^Outstanding_DR-1234_\d{4}-\d{2}-\d{2}\.xlsx$/);
  const data: Outstanding = { count: 0, amount: 0, byStatus: [], inFilters: { count: 0, amount: 0 }, outsideFilters: { count: 0, amount: 0 }, records: [] };
  const html = renderToStaticMarkup(<ToastProvider><OutstandingPanel data={data} filtered={false} onOpen={() => {}} exportFile={one} /></ToastProvider>);
  assert.ok(html.includes(">Export Excel<") && !html.includes("mon-records"));
  assert.ok(readFileSync(new URL("../src/components/Monitoring.tsx", import.meta.url), "utf8").includes('label="Export Outstanding Excel"'));
});
