/* eslint-disable @typescript-eslint/no-explicit-any */
import PDFDocument from "pdfkit";
import { oldCodeSuffix } from "../middleware/oldDriverCodes.js";
import ExcelJS from "exceljs";
import { config } from "../config/index.js";
import { AppError } from "../utils/AppError.js";
import { verticalLabel } from "../utils/vertical.js";
import { SettlementPayment } from "../models/SettlementPayment.js";
import { TrackingProject } from "../models/TrackingProject.js";
import { projectContext } from "./rsa.service.js";
import { paymentDetailsExcel, settlementDetailsExcel, suspenseFor } from "./paymentDetailsPdf.service.js";

/**
 * "Suspense Amount (daily payments with Reference No. / UTR)": the popup's own table (Source, Date, Description, Amount) and
 * its total, as a PDF and as a workbook. The records come from suspenseFor, exactly as the popup gets them, all of them.
 * Read-only: nothing is calculated here beyond formatting. The "Payment Details" exports are separate and unchanged.
 */
export interface SuspenseRow { source: string; date: string; description: string; amount: number }
export interface SuspenseHead { client: string; vertical: string; project: string; projectCode: string; trackup: string; pif: string; vehicle: string; driver: string; reference?: string }

const TITLE = "Suspense Amount (daily payments with Reference No. / UTR)";
const EMPTY = "No daily payment with a Reference No. / UTR is recorded for this driver on this vehicle.";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** dd-Mon-yyyy, as the app shows dates */
const fmtDate = (s: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s.slice(8)}-${MONTHS[Number(s.slice(5, 7)) - 1]}-${s.slice(0, 4)}` : s || "—");
/** The PDF's standard font has no ₹ glyph, so amounts print as "Rs." with Indian grouping. */
const rs = (n: number) => `${n < 0 ? "-" : ""}Rs. ${new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(n))}`;
const context = (h: SuspenseHead): [string, string][] => [
  ["Client", h.client], ["Vertical", h.vertical], ["Project", h.project], ["Project Code", h.projectCode], ["Trackup / JS No", h.trackup],
  ["PIF No", h.pif], ["Vehicle No", h.vehicle], ["Driver", h.driver], ...(h.reference ? [["Settlement No", h.reference] as [string, string]] : []),
];
const slug = (s: string) => s.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "") || "vehicle";

const LEFT = 30, WIDTH = 535, BOTTOM = 800;
const COLS = [{ t: "Source", w: 120 }, { t: "Date", w: 75 }, { t: "Description", w: 240 }, { t: "Amount", w: 100 }];

export function renderSuspensePdf(head: SuspenseHead, rows: SuspenseRow[], total: number): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: 0, bufferPages: true, info: { Title: TITLE, Author: config.companyName } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((res) => doc.on("end", () => res(Buffer.concat(chunks))));
  const font = (bold = false, size = 9) => doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(size).fillColor("#000");

  font(true, 13).text("Suspense Amount", LEFT, 28, { width: WIDTH });
  font(false, 9).fillColor("#555").text("Daily payments with Reference No. / UTR", LEFT, 46, { width: WIDTH });
  let y = 68;
  const ctx = context(head);
  for (let i = 0; i < ctx.length; i += 2) {
    let h = 11;
    ctx.slice(i, i + 2).forEach(([k, v], j) => {
      const x = LEFT + j * (WIDTH / 2);
      font(true).text(k, x, y, { width: 85 });
      font().text(v || "—", x + 88, y, { width: WIDTH / 2 - 95 });
      h = Math.max(h, doc.heightOfString(v || "—", { width: WIDTH / 2 - 95 }));
    });
    y += h + 5;
  }
  y += 8;

  /** One bordered row as tall as its longest cell; a new page repeats the header. */
  const row = (cells: string[], o: { header?: boolean; bold?: boolean; span?: boolean } = {}) => {
    const widths = o.span ? [COLS[0].w + COLS[1].w + COLS[2].w, COLS[3].w] : COLS.map((c) => c.w);
    font(o.header || o.bold);
    const height = Math.max(...cells.map((t, i) => doc.heightOfString(t || " ", { width: widths[i] - 8 }))) + 8;
    if (y + height > BOTTOM) {
      doc.addPage();
      y = 30;
      if (!o.header) row(COLS.map((c) => c.t), { header: true });
      font(o.header || o.bold);
    }
    let x = LEFT;
    if (o.header) doc.rect(LEFT, y, WIDTH, height).fill("#e5e7eb");
    cells.forEach((t, i) => {
      doc.lineWidth(0.6).strokeColor("#c8c8c8").rect(x, y, widths[i], height).stroke();
      const right = i === cells.length - 1;
      font(o.header || o.bold).text(t, x + 4, y + 4, { width: widths[i] - 8, align: right || (o.span && i === 0) ? "right" : "left" });
      x += widths[i];
    });
    y += height;
  };

  row(COLS.map((c) => c.t), { header: true });
  if (!rows.length) row([EMPTY, ""], { span: true });
  for (const r of rows) row([r.source, fmtDate(r.date), r.description, rs(r.amount)]);
  row(["Total of these records", rs(total)], { span: true, bold: true });

  const pages = doc.bufferedPageRange();
  for (let i = 0; i < pages.count; i++) {
    doc.switchToPage(i);
    font(false, 8).fillColor("#777").text(`Page ${i + 1} of ${pages.count}`, LEFT, 815, { width: WIDTH, align: "right", lineBreak: false });
  }
  doc.end();
  return done;
}

export async function renderSuspenseExcel(head: SuspenseHead, rows: SuspenseRow[], total: number): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = config.companyName;
  const ws = wb.addWorksheet("Suspense Records", { pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  [24, 14, 60, 16].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  const MONEY = '"₹"#,##,##0.00;-"₹"#,##,##0.00';

  ws.mergeCells("A1:D1");
  Object.assign(ws.getCell("A1"), { value: TITLE, font: { bold: true, size: 13 } });
  let n = 3;
  for (const [k, v] of context(head)) {
    ws.getCell(`A${n}`).value = k;
    ws.getCell(`A${n}`).font = { bold: true };
    ws.mergeCells(`B${n}:D${n}`);
    ws.getCell(`B${n}`).value = v || "—"; // stored as text: nothing typed by a user becomes a formula
    n++;
  }
  n++;
  const headerRow = n;
  ws.getRow(n).values = COLS.map((c) => c.t);
  ws.getRow(n).eachCell((c, i) => {
    c.font = { bold: true };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE5E7EB" } };
    c.alignment = { horizontal: i === 4 ? "right" : "left" };
  });
  ws.pageSetup.printTitlesRow = `${headerRow}:${headerRow}`;
  ws.views = [{ state: "frozen", ySplit: headerRow }];
  n++;
  if (!rows.length) {
    ws.mergeCells(`A${n}:D${n}`);
    ws.getCell(`A${n}`).value = EMPTY;
    n++;
  }
  for (const r of rows) {
    const isDate = /^\d{4}-\d{2}-\d{2}$/.test(r.date);
    const row = ws.getRow(n);
    row.values = [r.source, isDate ? new Date(`${r.date}T00:00:00Z`) : r.date, r.description, r.amount];
    if (isDate) row.getCell(2).numFmt = "dd-mmm-yyyy";
    row.getCell(3).alignment = { wrapText: true, vertical: "top" };
    row.getCell(4).numFmt = MONEY;
    n++;
  }
  ws.mergeCells(`A${n}:C${n}`);
  Object.assign(ws.getCell(`A${n}`), { value: "Total of these records", font: { bold: true }, alignment: { horizontal: "right" } });
  Object.assign(ws.getCell(`D${n}`), { value: total, font: { bold: true }, numFmt: MONEY });
  const thin = { style: "thin" as const, color: { argb: "FFC8C8C8" } };
  for (let r = headerRow; r <= n; r++) for (let c = 1; c <= 4; c++) ws.getCell(r, c).border = { top: thin, left: thin, bottom: thin, right: thin };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const campaignFrom = (proj: any): string | null => (proj?.projectType === "ROADSHOW" ? proj?.details?.startDate : proj?.details?.fromDate) ?? null;
const projectName = (proj: any, client: string, trackup: string) => (proj?.projectType === "ROADSHOW" ? `${client} Roadshow` : `${client} Signage – ${trackup}`);

/** From the Final Settlement form (not saved yet): the project vehicle's current driver, as the form's popup. */
async function ofProject(tvId: string, driverId?: string) {
  const ctx: any = await projectContext(tvId, undefined, driverId);
  const proj: any = await TrackingProject.findById(ctx._raw.project).lean();
  const { rows, total } = await suspenseFor(tvId, ctx._raw.driver, campaignFrom(proj));
  const client = ctx.clientName ?? "";
  const head: SuspenseHead = {
    client, vertical: verticalLabel(ctx.projectType) ?? "", project: projectName(proj, client, ctx.trackupNumber ?? ""), projectCode: proj?.projectCode ?? "", trackup: ctx.trackupNumber ?? "",
    pif: ctx.pifNumber ?? "", vehicle: ctx.vehicle?.vehicleNo ?? "", driver: [ctx.driver?.driverNumber, ctx.driver?.driverName].filter(Boolean).join(" / ") + (await oldCodeSuffix(ctx.driver?.driverNumber)),
  };
  return { head, rows, total, file: slug(String(ctx.vehicle?.vehicleNo ?? "")) };
}

/** From a saved Final Settlement (RSA / RSO): that settlement's own driver and project vehicle, as its popup. */
async function ofSettlement(id: string) {
  if (!/^[a-f0-9]{24}$/i.test(id)) throw new AppError("Invalid payment id", 400);
  const p: any = await SettlementPayment.findById(id).lean();
  if (!p || p.category !== "FINAL") throw new AppError("Final settlement not found", 404);
  const proj: any = await TrackingProject.findById(p.project).lean();
  const { rows, total } = await suspenseFor(String(p.trackingVehicle), String(p.driver), campaignFrom(proj));
  const client = p.clientName ?? "";
  const head: SuspenseHead = {
    client, vertical: verticalLabel(p.projectType) ?? "", project: projectName(proj, client, p.trackupNumber ?? ""), projectCode: proj?.projectCode ?? "", trackup: p.trackupNumber ?? "",
    pif: p.pifNumber ?? "", vehicle: p.vehicleNo ?? "", driver: [p.driverNumber, p.driverName].filter(Boolean).join(" / ") + (await oldCodeSuffix(p.driverNumber)), reference: p.paymentNumber ?? "",
  };
  return { head, rows, total, file: slug(String(p.paymentNumber ?? p.vehicleNo ?? "")) };
}

type Kind = "pdf" | "excel";
async function build(r: { head: SuspenseHead; rows: SuspenseRow[]; total: number; file: string }, kind: Kind) {
  return kind === "pdf"
    ? { name: `${r.file}-Suspense-Amount.pdf`, buffer: await renderSuspensePdf(r.head, r.rows, r.total) }
    : { name: `${r.file}-Suspense-Amount.xlsx`, buffer: await renderSuspenseExcel(r.head, r.rows, r.total) };
}
// the workbook is the Payment Details PDF's layout (heading, columns, date groups, totals); the PDF here is the Suspense Amount one
export const projectSuspenseExport = async (tvId: string, kind: Kind, driverId?: string) => (kind === "excel" ? paymentDetailsExcel(tvId, driverId) : build(await ofProject(tvId, driverId), kind));
export const settlementSuspenseExport = async (id: string, kind: Kind) => (kind === "excel" ? settlementDetailsExcel(id) : build(await ofSettlement(id), kind));
