/* eslint-disable @typescript-eslint/no-explicit-any */
import ExcelJS from "exceljs";
import { config } from "../config/index.js";
import { Driver } from "../models/Driver.js";
import { AppError } from "../utils/AppError.js";
import { verticalLabel } from "../utils/vertical.js";
import { monitoringOutstanding, type MonitoringQuery, type OutstandingExport } from "./monitoring.service.js";
import { driverDues, driverPaymentHistory, paidTotal, paymentHistoryRows, type HistoryRow } from "./paymentHistory.service.js";
import { CATEGORY_LABEL } from "./settlement.service.js";
import { addProjectCodes } from "../middleware/projectCodes.js";

/** Excel report of outstanding payments (read-only). Which payments are outstanding is decided by monitoring.service. */

const STATUS = { PENDING: "Pending Approval", APPROVED: "Approved" } as Record<string, string>;
const NOT_RECORDED = "Not recorded";
const MONEY = '"₹" #,##0.00';
const DATE = "dd-mmm-yyyy";
const FONT = "Arial";
const thin = { style: "thin" as const, color: { argb: "FFD3D3D3" } };
const border = { top: thin, left: thin, bottom: thin, right: thin };
const fill = (argb: string) => ({ type: "pattern" as const, pattern: "solid" as const, fgColor: { argb } });

type Kind = "text" | "int" | "money" | "date";
type Column = [header: string, width: number, kind?: Kind];
type Cell = string | number | null | undefined;

const istNow = () => new Date(Date.now() + 5.5 * 3600_000).toISOString();
const istDay = (v: unknown) => (v ? new Date(new Date(v as string).getTime() + 5.5 * 3600_000).toISOString().slice(0, 10) : null);
const asDate = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00Z`) : null);
const dmy = (v: string | null) => (v ? `${v.slice(8, 10)}-${v.slice(5, 7)}-${v.slice(0, 4)}` : null);
const sum = (values: number[]) => values.reduce((s, v) => s + Math.round(v * 100), 0) / 100;
const unique = (values: unknown[]) => [...new Set(values.filter(Boolean).map(String))];
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** The purpose exactly as saved on the payment: expense lines with their description, travel details and the other-deduction remark. */
export function paymentReason(p: any): string {
  const d = p.data ?? {};
  const lines = (d.expenses ?? []).map((e: any) => {
    const label = e.optionLabel ?? e.label;
    return e.description ? (label ? `${label}: ${e.description}` : String(e.description)) : String(label ?? "");
  });
  if (d.travelDetails) lines.push(`Travel: ${d.travelDetails}`);
  if (d.otherDeductionRemark) lines.push(`Other deduction: ${d.otherDeductionRemark}`);
  return unique(lines).join("; ") || NOT_RECORDED;
}

const amountOf = (r: { payment: any }) => r.payment.amount as number;

function title(ws: ExcelJS.Worksheet, text: string, columns: number) {
  ws.mergeCells(1, 1, 1, columns);
  const c = ws.getCell(1, 1);
  c.value = text;
  c.font = { name: FONT, size: 14, bold: true };
  ws.getRow(1).height = 22;
}

function put(cell: ExcelJS.Cell, value: Cell, kind: Kind = "text", bold = false) {
  // text is always stored as a string, so nothing typed by a user becomes a formula
  cell.value = kind === "date" ? asDate(value) : value === "" || value === undefined ? null : value;
  if (kind === "date") cell.numFmt = DATE;
  if (kind === "money") cell.numFmt = MONEY;
  if (kind === "int") cell.numFmt = "0";
  cell.font = { name: FONT, size: 10, bold };
  cell.alignment = { vertical: "top", wrapText: kind === "text" };
  cell.border = border;
}

/** Header row at `at` (bold, filtered) followed by the rows; returns the first free row. */
function table(ws: ExcelJS.Worksheet, at: number, columns: Column[], rows: Cell[][]) {
  columns.forEach(([header, width], i) => {
    ws.getColumn(i + 1).width = Math.max(ws.getColumn(i + 1).width ?? 0, width);
    const c = ws.getCell(at, i + 1);
    put(c, header, "text", true);
    c.fill = fill("FFE7E9EE");
  });
  rows.forEach((row, r) => row.forEach((v, i) => put(ws.getCell(at + 1 + r, i + 1), v, columns[i][2])));
  ws.autoFilter = { from: { row: at, column: 1 }, to: { row: at + rows.length, column: columns.length } };
  return at + 1 + rows.length;
}

function totalRow(ws: ExcelJS.Worksheet, row: number, columns: number, cells: [column: number, value: Cell, kind: Kind][]) {
  for (let i = 1; i <= columns; i++) {
    const found = cells.find(([c]) => c === i);
    put(ws.getCell(row, i), found?.[1] ?? null, found?.[2] ?? "text", true);
    ws.getCell(row, i).fill = fill("FFFFF2CC");
  }
}

const sheet = (wb: ExcelJS.Workbook, name: string, headerRow: number, xSplit = 0) =>
  wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: headerRow, xSplit }], pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 } });

export async function renderOutstandingWorkbook({ records, driver, filters }: OutstandingExport): Promise<Buffer> {
  const rows = [...records].sort((a, b) => a.driverName.localeCompare(b.driverName) || a.driverNumber.localeCompare(b.driverNumber) || a.payment.fromDate.localeCompare(b.payment.fromDate) || a.payment.paymentNumber.localeCompare(b.payment.paymentNumber));
  await addProjectCodes(rows.map((r) => r.payment)); // display only: the Project Code column
  const total = sum(rows.map(amountOf));
  const byStatus = (status: string) => sum(rows.filter((r) => r.payment.status === status).map(amountOf));
  const groups = (key: (r: (typeof rows)[number]) => string) => {
    const map = new Map<string, typeof rows>();
    for (const r of rows) map.set(key(r), [...(map.get(key(r)) ?? []), r]);
    return [...map.values()];
  };
  const drivers = groups((r) => String(r.payment.driver));
  const generated = istNow();
  const heading = driver ? `Outstanding Payments: ${driver.driverName} (${driver.driverNumber ?? "no driver ID"})` : "Outstanding Payments: All Drivers";

  const wb = new ExcelJS.Workbook();
  wb.creator = `${config.companyName} Driver Settlement`;
  wb.created = new Date();

  // ---- 1. summary
  const meta: [string, Cell, Kind?][] = [
    ["Report generated (IST)", `${dmy(generated.slice(0, 10))} ${generated.slice(11, 16)}`],
    ...(driver ? [["Selected driver", `${driver.driverName} (${driver.driverNumber ?? "-"})`] as [string, Cell]] : []),
    ["From Date", dmy(filters.from) ?? "Not applied"], ["To Date", dmy(filters.to) ?? "Not applied"], ["Vehicle Number", filters.vehicleNo ?? "All Vehicles"],
    ...(filters.search ? [["Driver search", filters.search] as [string, Cell]] : []),
    ["Included", "Pending Approval and Approved payments not yet paid, whose payment period and vehicle match the filters"],
  ];
  const totals: [string, number, Kind][] = [
    ["Total Drivers", drivers.length, "int"], ["Total Outstanding Records", rows.length, "int"], ["Total Outstanding Amount", total, "money"],
    ["Pending Approval Amount", byStatus("PENDING"), "money"], ["Approved Outstanding Amount", byStatus("APPROVED"), "money"],
  ];
  const headerAt = 2 + meta.length + 1 + 1 + totals.length + 2;
  const s1 = sheet(wb, "Outstanding Summary", headerAt);
  const summaryColumns: Column[] = [["Driver ID", 26], ["Driver Name", 30], ["Old Driver Code", 18], ["Mobile", 18], ["Vehicle Number", 28], ["Campaign Count", 16, "int"], ["Outstanding Records", 20, "int"], ["Total Outstanding", 20, "money"]];
  title(s1, heading, summaryColumns.length);
  let n = 2;
  for (const [label, value] of meta) {
    put(s1.getCell(n, 1), label, "text", true);
    s1.mergeCells(n, 2, n, summaryColumns.length);
    put(s1.getCell(n, 2), value);
    n += 1;
  }
  n += 1;
  put(s1.getCell(n++, 1), "Totals", "text", true);
  for (const [label, value, kind] of totals) {
    put(s1.getCell(n, 1), label, "text", true);
    put(s1.getCell(n, 2), value, kind, true);
    s1.getCell(n, 2).alignment = { horizontal: "right" };
    s1.getCell(n, 1).fill = s1.getCell(n, 2).fill = fill("FFFFF2CC");
    n += 1;
  }
  put(s1.getCell(headerAt - 1, 1), "Driver-wise summary", "text", true);
  const end = table(s1, headerAt, summaryColumns, drivers.map((g) => [
    g[0].driverNumber, g[0].driverName, g[0].oldDriverCode, g[0].mobileNumber, unique(g.map((r) => r.payment.vehicleNo)).join(", "), unique(g.map((r) => r.campaignKey)).length, g.length, sum(g.map(amountOf)),
  ]));
  totalRow(s1, end + 1, summaryColumns.length, [[1, "Total", "text"], [7, rows.length, "int"], [8, total, "money"]]);

  // ---- 2. one row per outstanding payment
  const detail: Column[] = [
    ["S.No", 6, "int"], ["Driver ID", 12], ["Driver Name", 20], ["Old Driver Code", 16], ["Mobile Number", 17], ["Payment Reference Number", 22], ["Payment Description", 24], ["Reason / Payment Purpose", 44],
    ["Client Name", 22], ["Project / Campaign Name", 34], ["Project Code", 14], ["Trackup Number", 19], ["PIF Number", 14], ["JS Number", 19], ["Vehicle Number", 15],
    ["Campaign Start Date", 14, "date"], ["Campaign End Date", 14, "date"], ["Payment Period From", 14, "date"], ["Payment Period To", 14, "date"],
    ["Payment Date", 14, "date"], ["Submitted Date", 14, "date"], ["Approved Date", 14, "date"], ["Payment Status", 17],
    ["Gross / Requested Amount", 18, "money"], ["Paid Amount", 14, "money"], ["Outstanding / Remaining Amount", 20, "money"],
    ["Vertical", 11], ["Fuel Total", 14, "money"], ["Food Amount", 14, "money"], ["Salary Advance", 15, "money"], ["Earnings Total", 15, "money"],
    ["Claimed Expenses", 17, "money"], ["Approved Expenses", 17, "money"], ["Rejected Expenses", 17, "money"], ["Total Deductions", 16, "money"], ["Suspense Amount", 16, "money"],
    ["Submitted By", 16], ["Approved By", 16],
  ];
  const s2 = sheet(wb, "Outstanding Payment Details", 3, 3);
  title(s2, heading, 8);
  const applied = `From: ${dmy(filters.from) ?? "not applied"}   To: ${dmy(filters.to) ?? "not applied"}   Vehicle: ${filters.vehicleNo ?? "All Vehicles"}${filters.search ? `   Driver search: ${filters.search}` : ""}`;
  s2.getCell(2, 1).value = applied;
  s2.getCell(2, 1).font = { name: FONT, size: 10, italic: true };
  const detailEnd = table(s2, 3, detail, rows.map((r, i) => {
    const p = r.payment, d = p.data ?? {}, daily = p.category === "DAILY";
    const approved = p.status === "APPROVED";
    return [
      i + 1, r.driverNumber, r.driverName, r.oldDriverCode, r.mobileNumber, p.paymentNumber, CATEGORY_LABEL[p.category as "DAILY" | "FINAL"], paymentReason(p),
      r.clientName, r.projectName, (p as { projectCode?: string }).projectCode ?? null, p.trackupNumber, p.pifNumber, p.jsNumber ?? d.jsNumber, p.vehicleNo,
      r.campaignStart, r.campaignEnd, p.fromDate, p.toDate,
      p.completion?.paymentDate, istDay(p.submittedOn ?? p.submittedAt), approved ? istDay(p.reviewedOn ?? p.reviewedAt) : null, STATUS[p.status],
      num(daily ? d.total : d.gross), 0, p.amount, // a payment is completed in full or not at all
      verticalLabel(p.projectType), num(d.dieselTotal), num(d.foodAmount), num(d.salaryAdvance), num(d.earningsTotal),
      num(d.claimedTotal), num(d.approvedTotal), num(daily ? null : d.rejectedTotal), num(daily ? d.deductTotal : d.totalDeduction), num(d.suspenseAmount),
      p.submittedBy, approved ? p.reviewedBy : null,
    ];
  }));
  totalRow(s2, detailEnd + 1, detail.length, [[2, "Total", "text"], [25, 0, "money"], [26, total, "money"]]);

  // ---- 3. one row per driver and campaign (project vehicle)
  const campaignColumns: Column[] = [
    ["Driver ID", 12], ["Driver Name", 20], ["Old Driver Code", 16], ["Client Name", 22], ["Campaign Name", 34], ["Project Code", 14], ["Trackup Number", 19], ["PIF Number", 14], ["JS Number", 19], ["Vehicle Number(s)", 28],
    ["Campaign Start Date", 14, "date"], ["Campaign End Date", 14, "date"], ["Outstanding Payment References", 44], ["Total Outstanding Amount", 20, "money"],
  ];
  const s3 = sheet(wb, "Campaign Details", 3, 2);
  title(s3, heading, 8);
  s3.getCell(2, 1).value = applied;
  s3.getCell(2, 1).font = { name: FONT, size: 10, italic: true };
  const campaignEnd = table(s3, 3, campaignColumns, groups((r) => r.campaignKey).map((g) => [
    g[0].driverNumber, g[0].driverName, g[0].oldDriverCode, g[0].clientName, g[0].projectName, (g[0].payment as { projectCode?: string }).projectCode ?? null, g[0].payment.trackupNumber, g[0].payment.pifNumber,
    unique(g.map((r) => r.payment.jsNumber ?? r.payment.data?.jsNumber)).join(", "), unique([...g[0].campaignVehicles, ...g.map((r) => r.payment.vehicleNo)]).join(", "),
    g[0].campaignStart, g[0].campaignEnd, g.map((r) => r.payment.paymentNumber).join(", "), sum(g.map(amountOf)),
  ]));
  totalRow(s3, campaignEnd + 1, campaignColumns.length, [[1, "Total", "text"], [14, total, "money"]]);

  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** The workbook and its file name. With nothing to report there is no file: the caller gets a clear message instead. */
export async function outstandingExport(q: MonitoringQuery, driverId?: string) {
  const data = await monitoringOutstanding(q, driverId);
  if (!data.records.length) throw new AppError(`No outstanding payment records match the selected filters${data.driver ? ` for ${data.driver.driverName}` : ""}`, 404);
  const who = data.driver ? `Outstanding_${String(data.driver.driverNumber || "Driver").replace(/[^A-Za-z0-9-]+/g, "-")}` : "Monitoring_Outstanding_All_Drivers";
  return { filename: `${who}_${istNow().slice(0, 10)}.xlsx`, buffer: await renderOutstandingWorkbook(data) };
}

// ---------------------------------------------------------------- payment history

/** The same colours as the badge on screen: Signage red, Roadshow black, white text. */
function workspaceCell(cell: ExcelJS.Cell, workspace: string | null) {
  if (workspace !== "SIGNAGE" && workspace !== "ROADSHOW") return;
  cell.fill = fill(workspace === "SIGNAGE" ? "FFD71920" : "FF000000");
  cell.font = { name: FONT, size: 10, bold: true, color: { argb: "FFFFFFFF" } };
  cell.alignment = { vertical: "top", horizontal: "center" };
}
const words = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();

const HISTORY_COLUMNS: Column[] = [
  ["S.No", 6, "int"], ["Driver ID", 12], ["Driver Name", 20], ["Date", 13, "date"], ["Workspace", 13], ["Payment Type", 25], ["Payment Number", 22], ["Status", 18],
  ["Client Name", 22], ["Project / Campaign Name", 30], ["Project Code", 13], ["Trackup Number", 19], ["PIF Number", 13], ["Vehicle Number", 15], ["Period From", 13, "date"], ["Period To", 13, "date"],
  ["Gross Amount", 15, "money"], ["Deduction Details", 46], ["Total Deductions", 16, "money"], ["Net / Payment Amount", 18, "money"], ["Closing Balance", 16, "money"],
  ["Payment Date", 13, "date"], ["Payment Mode", 14], ["Payment Reference", 22], ["Entered By", 14], ["Remarks", 34],
];

/**
 * One row per saved entry, oldest first within each driver, and one summary row per driver. There is no grand total of amounts: the
 * list holds payments, advances and carry forwards together, so their sum would count the same money more than once.
 */
export async function renderPaymentHistoryWorkbook(rows: HistoryRow[], drivers: Cell[][], heading: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = `${config.companyName} Driver Settlement`;
  wb.created = new Date();
  const generated = istNow();
  const start = (name: string, xSplit: number) => {
    const ws = sheet(wb, name, 3, xSplit);
    title(ws, heading, 8);
    ws.getCell(2, 1).value = `Generated ${dmy(generated.slice(0, 10))} ${generated.slice(11, 16)} IST. Signage and Roadshow entries together, every status.`;
    ws.getCell(2, 1).font = { name: FONT, size: 10, italic: true };
    return ws;
  };
  const s1 = start("Payment History", 5);
  table(s1, 3, HISTORY_COLUMNS, rows.map((r, i) => [
    i + 1, r.driverNumber, r.driverName, r.date, r.workspace ? verticalLabel(r.workspace) : NOT_RECORDED, r.typeLabel, r.paymentNumber, STATUS[r.status] ?? words(r.status),
    r.clientName, r.projectName, r.projectCode, r.trackupNumber, r.pifNumber, r.vehicleNo, r.fromDate, r.toDate,
    r.gross, r.deductions.map((d) => `${d.label}: ${d.amount.toFixed(2)}`).join("; "), r.deductionTotal, r.amount, r.closingBalance,
    r.paymentDate, r.paymentMode, r.reference, r.enteredBy, r.remarks,
  ]));
  rows.forEach((r, i) => workspaceCell(s1.getCell(4 + i, 5), r.workspace));
  table(start("Driver Summary", 2), 3, [
    ["Driver ID", 14], ["Driver Name", 26], ["Old Driver Code", 18], ["Entries", 10, "int"], ["Signage Entries", 16, "int"], ["Roadshow Entries", 17, "int"], ["First Entry", 13, "date"], ["Latest Entry", 13, "date"],
    ["Total Paid (Daily + Final)", 24, "money"], ["Pending Closing Balance", 23, "money"], ["Suspense Carried Forward", 24, "money"],
  ], drivers);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** One driver, or every driver (`driverId` left out). */
export async function paymentHistoryExport(driverId?: string) {
  const one = driverId === undefined ? null : await driverPaymentHistory(driverId);
  const all = one ? one.items : await paymentHistoryRows();
  if (!all.length) throw new AppError(`No payment entries are recorded${one ? ` for ${one.driver.driverName}` : ""}`, 404);
  const masters: any[] = await Driver.find({ _id: { $in: unique(all.map((r) => r.driver)) } }).select("driverNumber oldDriverCode driverName").lean();
  const master = new Map(masters.map((d) => [String(d._id), d]));
  const groups = new Map<string, HistoryRow[]>();
  for (const r of all) {
    const g = groups.get(r.driver ?? "");
    if (g) g.push(r);
    else groups.set(r.driver ?? "", [r]);
  }
  const name = (id: string, rows: HistoryRow[]) => String(id ? master.get(id)?.driverName ?? rows.at(-1)!.driverName ?? "" : "Vehicle only (no driver)");
  const sorted = [...groups].sort(([a, x], [b, y]) => Number(!a) - Number(!b) || name(a, x).localeCompare(name(b, y)) || a.localeCompare(b));
  const drivers: Cell[][] = [];
  for (const [id, rows] of sorted) {
    const d = master.get(id);
    const dues = one ? one.summary : id ? await driverDues(id) : null;
    const count = (ws: string) => rows.filter((r) => r.workspace === ws).length;
    drivers.push([d?.driverNumber ?? rows.at(-1)!.driverNumber, name(id, rows), d?.oldDriverCode, rows.length, count("SIGNAGE"), count("ROADSHOW"), rows[0].date, rows.at(-1)!.date, paidTotal(rows), dues?.closingBalance, dues?.carriedForward]);
  }
  const who = one ? `Payment_History_${String(one.driver.driverNumber || "Driver").replace(/[^A-Za-z0-9-]+/g, "-")}` : "Payment_History_All_Drivers";
  const heading = one ? `Payment History: ${one.driver.driverName} (${one.driver.driverNumber ?? "no driver ID"})` : "Payment History: All Drivers";
  return { filename: `${who}_${istNow().slice(0, 10)}.xlsx`, buffer: await renderPaymentHistoryWorkbook(sorted.flatMap(([, rows]) => rows), drivers, heading) };
}
