import ExcelJS from "exceljs";
import type { DetailGroup, DetailHead, DetailLine } from "./paymentDetailsPdf.service.js";

/**
 * The "Payment Details" workbook of a final settlement's suspense records, laid out like the Report.xlsx reference: same
 * columns, widths, merges, fonts and borders. The records are the ones the PDF prints, grouped here by date.
 */
const WIDTHS = [1.15, 0.15, 13.71, 0.15, 0.87, 16, 14.87, 12.9, 0.34, 12.58, 1.96, 1.16, 0.42, 13.29, 0.02, 0.15, 0.15, 14.57, 1.97, 0.15, 14.73, 0.02, 0.55];
/** First and last column of each table column: Description, Reason, Amount, Mode, Payment Date, Check/DD Date, Check/DD No, Bank Name. */
const SPANS = [["B", "E"], ["F", "F"], ["G", "G"], ["H", "H"], ["I", "K"], ["L", "N"], ["O", "R"], ["S", "U"]] as const;
const COLUMNS = ["Description", "Reason", "Amount", "Mode", "Payment Date", "Check/DD Date", "Check/DD No", "Bank Name"];
/** The heading and totals keep the reference layout; the Reason column (F) pushes everything from F on one column right. */
const sh = (c: string) => (c >= "F" ? String.fromCharCode(c.charCodeAt(0) + 1) : c);
const MONEY = "0.00";
const thin: Partial<ExcelJS.Border> = { style: "thin", color: { argb: "FFD3D3D3" } };

type Value = string | number | Date;
const date = (s: string): Value => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00Z`) : s);

export async function renderPaymentDetailsExcel(head: DetailHead, groups: DetailGroup[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Sheet1", {
    views: [{ showGridLines: false }],
    pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.2, right: 0.2, top: 0.2, bottom: 0.2, header: 0.2, footer: 0.2 } },
  });
  WIDTHS.forEach((width, i) => (ws.getColumn(i + 1).width = width));

  /** Writes one (merged) cell. Text is always stored as a string, so nothing typed by a user becomes a formula. */
  const put = (row: number, from: string, to: string, value: Value, opts: { align?: "left" | "right" | "center"; border?: boolean; fill?: boolean } = {}) => {
    if (from !== to) ws.mergeCells(`${from}${row}:${to}${row}`);
    const c = ws.getCell(`${from}${row}`);
    c.value = value;
    c.font = { name: "Arial", size: 10, bold: true, color: { argb: "FF000000" } };
    c.alignment = { horizontal: opts.align ?? "left", vertical: "top", wrapText: true };
    if (typeof value === "number") c.numFmt = MONEY;
    if (value instanceof Date) c.numFmt = "dd-mm-yyyy";
    if (opts.border) c.border = { top: thin, left: thin, bottom: thin, right: thin };
    if (opts.fill) c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD3D3D3" } };
  };
  /** Excel does not fit the height of merged cells by itself. */
  const height = (row: number, texts: [string, number][]) => (ws.getRow(row).height = 14 * Math.max(1, ...texts.map(([t, perLine]) => Math.ceil(t.length / perLine))) + 4);

  const at = (row: number, from: string, to: string, value: Value, opts: Parameters<typeof put>[4] = {}) => put(row, sh(from), sh(to), value, opts);
  at(2, "B", "T", "Payment Details", { align: "center" });
  if (head.vertical) at(3, "C", "I", `Vertical : ${head.vertical}`);
  const heading: [string, string, string, string][] = [
    ["Client Name", head.client, "Account Name", head.accountName],
    ["Vehicle No", head.vehicle, "Account No", head.accountNo],
    ["Driver Name", head.driver, "Bank Name", head.bank],
  ];
  heading.forEach(([l, lv, r, rv], i) => {
    const n = 4 + i * 2;
    at(n, "C", "D", l);
    at(n, "E", "I", lv);
    at(n, "L", "O", r);
    at(n, "P", "T", rv);
    height(n, [[lv, 28], [rv, 24]]);
  });

  let n = 11;
  const row = (cells: Value[], header = false) => {
    SPANS.forEach(([from, to], i) => put(n, from, to, cells[i] ?? "", { border: true, fill: header, align: !header && i === 2 ? "right" : "left" }));
    n += 1;
  };
  row(COLUMNS, true);
  ws.pageSetup.printTitlesRow = "11:11";

  const days = new Map<string, DetailLine[]>();
  for (const g of groups) days.set(g.date, [...(days.get(g.date) ?? []), ...g.lines]);
  let total = 0;
  for (const [day, lines] of days) {
    row([date(day)]);
    for (const l of lines) {
      height(n, [[l.description, 14], [l.reason, 16], [l.refNo, 14], [l.bank, 14], [l.mode, 11]]);
      row([l.description, l.reason, l.paise / 100, l.mode, date(l.paymentDate), date(l.refDate), l.refNo, l.bank]);
    }
    const paise = lines.reduce((s, l) => s + l.paise, 0);
    total += paise;
    put(n, "B", "E", "Total", { align: "right", border: true });
    put(n, "G", "G", paise / 100, { align: "right", border: true });
    n += 1;
  }
  at(n + 1, "H", "Q", "Total Payment Amount :", { align: "right" });
  at(n + 1, "R", "T", total / 100, { align: "right" });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
