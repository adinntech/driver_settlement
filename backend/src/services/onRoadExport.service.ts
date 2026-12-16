/* eslint-disable @typescript-eslint/no-explicit-any */
import ExcelJS from "exceljs";
import { config } from "../config/index.js";
import { addOldDriverCodes } from "../middleware/oldDriverCodes.js";
import { addProjectCodes } from "../middleware/projectCodes.js";
import { verticalLabel } from "../utils/vertical.js";
import { listOnRoadVehicles, type OnRoadQuery } from "./onRoad.service.js";

// the same wording and date formats as the On Road Vehicles table
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (ymd: unknown) => (typeof ymd === "string" && /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? `${ymd.slice(8)}-${MONTHS[Number(ymd.slice(5, 7)) - 1]}-${ymd.slice(0, 4)}` : "—");
const moment = (at: unknown) => {
  if (!at) return "—";
  const ist = new Date(new Date(at as string).getTime() + 5.5 * 3600_000).toISOString();
  const h = Number(ist.slice(11, 13));
  return `${day(ist.slice(0, 10))}, ${String(h % 12 || 12).padStart(2, "0")}:${ist.slice(14, 16)} ${h < 12 ? "AM" : "PM"}`;
};
const STATUS: Record<string, string> = { PENDING: "Pending Approval", APPROVED: "Approved", REJECTED: "Rejected", COMPLETED: "Completed" };

function paymentsText(r: any): string {
  const p = r.dailyPayments;
  const parts = p.count ? [`${p.count} payment${p.count > 1 ? "s" : ""}`] : ["No daily payments yet"];
  if (p.count && p.pending) parts.push(`${p.pending} pending RSOM`);
  if (p.count && p.rejected) parts.push(`${p.rejected} rejected`);
  if (p.count && p.lastPaidUpTo) parts.push(`up to ${day(p.lastPaidUpTo)}`);
  const finals: any[] = r.finalSettlements ?? [];
  const text = (f: any) => ` · Final ${f.paymentNumber}${finals.length > 1 && f.driverName ? ` (${f.driverName})` : ""} · ${STATUS[f.status] ?? f.status}`;
  return parts.join(" · ") + finals.map(text).join("");
}

/** Column order = the On Road Vehicles table (without its selection and action columns). */
const COLUMNS: { header: string; width: number; value: (r: any) => string }[] = [
  { header: "Project Code", width: 14, value: (r) => r.projectCode || "—" },
  { header: "Trackup No", width: 16, value: (r) => r.trackupNumber ?? "—" },
  { header: "PIF No", width: 24, value: (r) => `${r.pifNumber}${r.historical ? " (Historical)" : ""}` },
  { header: "Client", width: 28, value: (r) => r.clientName ?? "—" },
  { header: "Vertical", width: 12, value: (r) => verticalLabel(r.projectType) || "—" },
  { header: "Vehicle No", width: 26, value: (r) => `${r.vehicleNo ?? "—"}${r.requestedVehicleType ? ` (${r.requestedVehicleType})` : ""}` },
  { header: "Driver", width: 34, value: (r) => `${r.driverName ?? "—"}${r.driverNumber ? ` · ${r.driverNumber}${r.oldDriverCode ? ` (Old: ${r.oldDriverCode})` : ""}` : ""}` },
  { header: "Campaign", width: 28, value: (r) => (r.campaignFromDate ? `${day(r.campaignFromDate)} → ${day(r.campaignToDate)}` : "—") },
  { header: "Delivered", width: 34, value: (r) => `${moment(r.deliveredOn ?? r.deliveredAt)}${r.deliveredBy ? ` by ${r.deliveredBy}` : ""}` },
  { header: "Daily Payments", width: 60, value: paymentsText },
];

/** Every record matching the filters, with the same Total Vehicles In Use as the screen. */
export async function onRoadWorkbook(q: OnRoadQuery): Promise<{ name: string; buffer: Buffer }> {
  const data = await listOnRoadVehicles(q, true);
  await addOldDriverCodes(data.items);
  await addProjectCodes(data.items);
  const wb = new ExcelJS.Workbook();
  wb.creator = `${config.companyName} Driver Settlement`;
  const ws = wb.addWorksheet("On Road Vehicles", { views: [{ state: "frozen", ySplit: 3 }] });
  COLUMNS.forEach((c, i) => (ws.getColumn(i + 1).width = c.width));
  ws.addRow(["Total Vehicles In Use", data.vehiclesInUse]).font = { bold: true, size: 13 };
  ws.getCell("B1").alignment = { horizontal: "left" };
  ws.addRow([]);
  const head = ws.addRow(COLUMNS.map((c) => c.header));
  head.font = { bold: true, color: { argb: "FFFFFFFF" } };
  head.eachCell((cell) => (cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F3A5F" } }));
  for (const r of data.items) ws.addRow(COLUMNS.map((c) => c.value(r)));
  ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: COLUMNS.length } };
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  return { name: `On-Road-Vehicles-${today}.xlsx`, buffer: Buffer.from(await wb.xlsx.writeBuffer()) };
}
