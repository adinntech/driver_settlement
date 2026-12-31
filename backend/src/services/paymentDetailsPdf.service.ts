/* eslint-disable @typescript-eslint/no-explicit-any */
import PDFDocument from "pdfkit";
import { addOldDriverCodes } from "../middleware/oldDriverCodes.js";
import { config } from "../config/index.js";
import { Driver } from "../models/Driver.js";
import { countedHistorical } from "../models/HistoricalSuspense.js";
import { PAYMENT_MODE_LABEL, SettlementPayment } from "../models/SettlementPayment.js";
import { TrackingProject } from "../models/TrackingProject.js";
import { AppError } from "../utils/AppError.js";
import { unseal } from "../utils/secureField.js";
import { verticalLabel } from "../utils/vertical.js";
import { projectContext } from "./rsa.service.js";
import { ioclFor, ioclSaved, type IoclFuel } from "./iocl.service.js";
import { advancesFor } from "./suspenseLedger.js";
import { renderPaymentDetailsExcel } from "./suspenseExcel.js";

/**
 * Suspense records of one driver on one project vehicle, and their "Payment Details" PDF. The rule: an approved or paid Daily
 * Payment counts only once its payment is recorded (completion, entered by RSA), and then for its whole
 * Total Payable: its lines (salary advance, diesel, food, expenses, deductions negative) add up to exactly that, each counted once.
 * Driver advances of the campaign are included as before, and so are the driver's fuel sales of the uploaded IOCL statements. The Suspense Amount, the popup and the PDF all come from here.
 * Read-only.
 */
export interface DetailLine { source: string; date: string; description: string; paise: number; mode: string; paymentDate: string; refDate: string; refNo: string; bank: string; workspace?: string }
export interface DetailGroup { date: string; lines: DetailLine[]; paise: number }
export interface DetailHead { vertical?: string; client: string; vehicle: string; driver: string; accountName: string; accountNo: string; bank: string }

const ist = (d: Date | string) => new Date(new Date(d).getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
const dmy = (s: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? s.split("-").reverse().join("-") : s);
const money = (paise: number) => (paise / 100).toFixed(2);
const paiseOf = (n: unknown) => Math.round((Number(n) || 0) * 100);

/** One group per saved record (a daily payment, or one advance), oldest first, each with its own total. */
export function paymentGroups(advances: any[], payments: any[], fuel: IoclFuel["sales"] = []): DetailGroup[] {
  const groups: DetailGroup[] = [];
  const add = (date: string, lines: DetailLine[]) => {
    if (lines.length) groups.push({ date, lines, paise: lines.reduce((s, l) => s + l.paise, 0) });
  };
  for (const a of advances) {
    const date = ist(a.advanceOn ?? a.submittedAt);
    add(date, [{ source: "Driver Advance", date, description: `Driver Advance (${a.workingDays} working days)`, paise: paiseOf(a.finalAdvanceAmount), mode: "", paymentDate: "", refDate: "", refNo: "", bank: "", workspace: a.workspace }]);
  }
  for (const p of payments) {
    const c = p.completion;
    const d = p.data ?? {};
    const date = c?.paymentDate ?? p.fromDate;
    const paid = {
      source: p.previousDataEntry ? `Previous Data · ${p.paymentNumber}` : p.paymentNumber, date, mode: c ? PAYMENT_MODE_LABEL[c.paymentMode] ?? c.paymentMode : d.cashInHand ? "Cash" : "",
      paymentDate: c?.paymentDate ?? "", refDate: c?.referenceDate ?? "", refNo: c?.referenceNumber ?? "", bank: c?.bankName ?? "", workspace: p.projectType,
    };
    const lines: DetailLine[] = [];
    const line = (description: string, amount: unknown, mode?: string) => {
      if (paiseOf(amount)) lines.push({ ...paid, mode: paid.mode || mode || "", description, paise: paiseOf(amount) });
    };
    line("Salary Advance", d.salaryAdvance);
    for (const x of d.dieselEntries ?? []) line(x.reference ? `Diesel - ${x.reference}` : p.previousDataEntry || p.paymentNumber === "Previous Data" ? "Fuel" : "Diesel", x.amount, x.mode);
    line("Food", d.foodAmount);
    for (const e of d.expenses ?? []) line(`${e.optionLabel}${e.description ? ` - ${e.description}` : ""}${e.deduct ? " (deduction)" : ""}`, e.deduct ? -e.amount : e.amount);
    add(date, lines);
  }
  for (const s of fuel)
    add(s.txnDate, [{ source: "IOCL Data", date: s.txnDate, description: "Fuel - IOCL CARD", paise: paiseOf(s.amount), mode: "IOCL Card", paymentDate: s.txnDate, refDate: "", refNo: s.txnId, bank: "", workspace: s.workspace }]);
  return groups.sort((a, b) => a.date.localeCompare(b.date));
}

const COLUMNS = ["Reason", "Amount", "Mode", "Payment Date", "Check/DD Date", "Check/DD No", "Bank Name"];
const LEFT = 20, WIDTH = 555, CELL = WIDTH / COLUMNS.length, BOTTOM = 810;

export function renderPaymentDetails(head: DetailHead, groups: DetailGroup[]): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: 0, info: { Title: "Payment Details", Author: config.companyName } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((res) => doc.on("end", () => res(Buffer.concat(chunks))));
  drawPaymentDetails(doc, head, groups);
  doc.end();
  return done;
}

/** The Payment Details layout drawn onto `doc`'s current page (the caller creates, adds pages to and ends the document). */
function drawPaymentDetails(doc: PDFKit.PDFDocument, head: DetailHead, groups: DetailGroup[]) {
  const font = (bold = false) => doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(9).fillColor("#000");

  font(true).text("Payment Details", LEFT, 24, { width: WIDTH, align: "center" });
  if (head.vertical) font().text(`Vertical : ${head.vertical}`, LEFT + 4, 24);
  let y = 48;
  const left = [["Client Name", head.client], ["Vehicle No", head.vehicle], ["Driver Name", head.driver]];
  const right = [["Account Name", head.accountName], ["Account No", head.accountNo], ["Bank Name", head.bank]];
  for (let i = 0; i < 3; i++) {
    font();
    const h = Math.max(doc.heightOfString(left[i][1], { width: 220 }), doc.heightOfString(right[i][1], { width: 170 }), 11);
    doc.text(left[i][0], LEFT + 4, y).text(left[i][1], LEFT + 78, y, { width: 220 });
    doc.text(right[i][0], 330, y).text(right[i][1], 402, y, { width: 170 });
    y += h + 9;
  }

  /** One bordered row, as tall as its longest cell; a new page repeats the column header. */
  const row = (cells: string[], opts: { bold?: boolean[]; header?: boolean } = {}) => {
    const height = Math.max(...cells.map((t, i) => (font(opts.header || opts.bold?.[i]), doc.heightOfString(t || " ", { width: CELL - 6 })))) + 8;
    if (y + height > BOTTOM) {
      doc.addPage();
      y = 24;
      if (!opts.header) row(COLUMNS, { header: true });
    }
    if (opts.header) doc.rect(LEFT, y, WIDTH, height).fill("#d3d3d3");
    cells.forEach((t, i) => {
      const x = LEFT + i * CELL;
      if (!opts.header) doc.lineWidth(0.8).strokeColor("#d3d3d3").rect(x, y, CELL, height).stroke();
      const isTotal = i === 0 && t === "Total";
      font(opts.header || opts.bold?.[i]).text(t, x + 3, y + 4, { width: CELL - 6, align: !opts.header && (i === 1 || isTotal) ? "right" : "left" });
    });
    y += height;
  };

  row(COLUMNS, { header: true });
  for (const g of groups) {
    row([dmy(g.date), "", "", "", "", "", ""], { bold: [true] });
    for (const l of g.lines) row([l.source === "Driver Advance" ? l.description : `${l.description} (${l.source})`, money(l.paise), l.mode, dmy(l.paymentDate), dmy(l.refDate), l.refNo, l.bank]);
    row(["Total", money(g.paise), "", "", "", "", ""], { bold: [false, true] });
  }
  if (y + 24 > BOTTOM) {
    doc.addPage();
    y = 24;
  }
  font(true).text("Total Payment Amount :", 300, y + 8, { width: 170, align: "right" });
  doc.text(money(groups.reduce((s, g) => s + g.paise, 0)), 475, y + 8, { width: 97, align: "right" });
}

/**
 * Salary statement, page 2: this saved settlement's suspense records, the same data and layout as its "Suspense Records → Download PDF"
 * (ofSettlement + the Payment Details renderer). Starts a new page on `doc`; draws nothing, and adds no page, when there are no records.
 */
export async function appendSettlementSuspense(doc: PDFKit.PDFDocument, id: string): Promise<boolean> {
  const { p, groups } = await ofSettlement(id);
  if (!groups.length) return false;
  await addOldDriverCodes(p);
  doc.addPage();
  drawPaymentDetails(doc, settlementHead(p), groups);
  return true;
}

/**
 * The one lookup: records of this driver on this project vehicle only (any allotment of it), each payment once.
 * `fuel`: the IOCL sales to count, for a saved settlement its own; without it, those matched now.
 */
export async function suspenseFor(trackingVehicle: string, driver: string, campaignFrom: string | null, fuel?: IoclFuel) {
  const [iocl, advances, payments, previous]: any[] = await Promise.all([
    fuel ?? ioclFor(trackingVehicle, driver),
    advancesFor(trackingVehicle, driver, campaignFrom),
    SettlementPayment.find({ trackingVehicle, driver, category: "DAILY", status: { $in: ["APPROVED", "COMPLETED"] }, "completion.paymentDate": /\S/ }).sort({ fromDate: 1 }).lean(),
    countedHistorical(trackingVehicle, driver), // Previous Data (latest submitted revision of each entry), counted once
  ]);
  // a submitted entry is counted through its completed daily payment; only one without a payment is added here
  const paid = new Set(payments.map((p: any) => String(p.previousDataEntry)));
  const historical = previous.filter((h: any) => !paid.has(String(h.entryId))).map((h: any) => ({
    paymentNumber: "Previous Data", fromDate: h.fromDate, data: h.data,
    completion: { paymentDate: h.paymentDate, paymentMode: h.paymentMode, referenceNumber: h.referenceNumber, bankName: h.bankName },
  }));
  const groups = paymentGroups(advances, [...payments, ...historical], iocl.sales);
  const lines = groups.flatMap((g) => g.lines);
  return {
    groups,
    advances: (advances as any[]).map((a) => ({ advance: String(a._id), amount: a.finalAdvanceAmount as number })),
    rows: lines.map((l) => ({ source: l.source, date: l.date, description: l.description, amount: l.paise / 100, workspace: l.workspace })),
    total: lines.reduce((s, l) => s + l.paise, 0) / 100,
    iocl: iocl as IoclFuel,
  };
}

const campaignFrom = (proj: any): string | null => (proj?.projectType === "ROADSHOW" ? proj?.details?.startDate : proj?.details?.fromDate) ?? null;
const fileName = (vehicleNo: unknown) => `payment-details-${String(vehicleNo ?? "vehicle").replace(/[^A-Za-z0-9]/g, "")}.pdf`;

/** From the Final Settlement form, with the driver's full account number. */
export async function paymentDetailsPdf(tvId: string, driverId?: string): Promise<{ name: string; buffer: Buffer }> {
  const ctx = await projectContext(tvId, undefined, driverId);
  const [proj, driver]: any[] = await Promise.all([TrackingProject.findById(ctx._raw.project).lean(), Driver.findById(ctx._raw.driver).lean()]);
  const { groups } = await suspenseFor(tvId, ctx._raw.driver, campaignFrom(proj));
  const buffer = await renderPaymentDetails({
    vertical: verticalLabel(ctx.projectType),
    client: ctx.clientName ?? "", vehicle: ctx.vehicle.vehicleNo ?? "", driver: [ctx.driver.driverNumber, ctx.driver.driverName].filter(Boolean).join("/") + (driver?.oldDriverCode ? ` (Old: ${driver.oldDriverCode})` : ""),
    accountName: driver?.accountName ?? "", accountNo: driver?.accountNumber ?? "", bank: driver?.bankName ?? "",
  }, groups);
  return { name: fileName(ctx.vehicle.vehicleNo), buffer };
}

/** The popup's "Download Suspense Excel": the Payment Details PDF as a workbook (same heading, columns, date groups and totals). */
export async function paymentDetailsExcel(tvId: string, driverId?: string): Promise<{ name: string; buffer: Buffer }> {
  const ctx = await projectContext(tvId, undefined, driverId);
  const [proj, driver]: any[] = await Promise.all([TrackingProject.findById(ctx._raw.project).lean(), Driver.findById(ctx._raw.driver).lean()]);
  const { groups } = await suspenseFor(tvId, ctx._raw.driver, campaignFrom(proj));
  const buffer = await renderPaymentDetailsExcel({
    vertical: verticalLabel(ctx.projectType),
    client: ctx.clientName ?? "", vehicle: ctx.vehicle.vehicleNo ?? "", driver: [ctx.driver.driverNumber, ctx.driver.driverName].filter(Boolean).join("/") + (driver?.oldDriverCode ? ` (Old: ${driver.oldDriverCode})` : ""),
    accountName: driver?.accountName ?? "", accountNo: driver?.accountNumber ?? "", bank: driver?.bankName ?? "",
  }, groups);
  return { name: `${String(ctx.vehicle.vehicleNo ?? "vehicle").replace(/[^A-Za-z0-9]/g, "")}-Suspense-Amount.xlsx`, buffer };
}

/** From a saved Final Settlement (RSA / RSO): the same records, for that settlement's own driver and project vehicle. */
async function ofSettlement(id: string) {
  if (!/^[a-f0-9]{24}$/i.test(id)) throw new AppError("Invalid payment id", 400);
  const p: any = await SettlementPayment.findById(id).lean();
  if (!p || p.category !== "FINAL") throw new AppError("Final settlement not found", 404);
  const proj: any = await TrackingProject.findById(p.project).lean();
  return { p, ...(await suspenseFor(String(p.trackingVehicle), String(p.driver), campaignFrom(proj), await ioclSaved(p.data?.iocl?.txnIds ?? [], p.projectType))) };
}

export async function settlementSuspense(id: string) {
  const { p, rows, total } = await ofSettlement(id);
  return { rows, total, saved: p.data?.suspenseTotal ?? p.data?.suspenseAmount ?? 0 };
}

/** The heading of a saved settlement's statement: its own driver, vehicle and bank snapshot. */
const settlementHead = (p: any): DetailHead => ({
  vertical: verticalLabel(p.projectType),
  client: p.clientName ?? "", vehicle: p.vehicleNo ?? "", driver: [p.driverNumber, p.driverName].filter(Boolean).join("/") + (p.oldDriverCode ? ` (Old: ${p.oldDriverCode})` : ""),
  accountName: p.bank?.accountName ?? "", accountNo: unseal(p.bank?.account) ?? "", bank: p.bank?.bankName ?? "",
});

export async function settlementSuspensePdf(id: string): Promise<{ name: string; buffer: Buffer }> {
  const { p, groups } = await ofSettlement(id);
  const buffer = await renderPaymentDetails((await addOldDriverCodes(p), settlementHead(p)), groups);
  return { name: fileName(p.vehicleNo), buffer };
}

/** The saved settlement's popup workbook: the PDF's records as they are now (the check below belongs to the statement download). */
export async function settlementDetailsExcel(id: string): Promise<{ name: string; buffer: Buffer }> {
  const { p, groups } = await ofSettlement(id);
  const buffer = await renderPaymentDetailsExcel((await addOldDriverCodes(p), settlementHead(p)), groups);
  return { name: `${String(p.paymentNumber ?? p.vehicleNo ?? "settlement").replace(/[^A-Za-z0-9]+/g, "-")}-Suspense-Amount.xlsx`, buffer };
}

/** The same records as the PDF, as a workbook. Refused when they no longer add up to the Suspense Amount saved on the settlement. */
export async function settlementSuspenseExcel(id: string): Promise<{ name: string; buffer: Buffer }> {
  const { p, groups, total } = await ofSettlement(id);
  const saved = p.data?.suspenseTotal ?? p.data?.suspenseAmount ?? 0; // all the records, including any excess carried on
  if (paiseOf(total) !== paiseOf(saved))
    throw new AppError(`The suspense records now total ₹${money(paiseOf(total))}, but ₹${money(paiseOf(saved))} is saved on this settlement; the Excel file was not created`, 409);
  const buffer = await renderPaymentDetailsExcel((await addOldDriverCodes(p), settlementHead(p)), groups);
  return { name: `${String(p.paymentNumber).replace(/[^A-Za-z0-9]+/g, "-")}-Suspense-Records.xlsx`, buffer };
}
