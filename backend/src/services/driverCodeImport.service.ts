/* eslint-disable @typescript-eslint/no-explicit-any */
import ExcelJS from "exceljs";
import { Driver } from "../models/Driver.js";
import { validateDriver } from "../validators/driver.validator.js";
import { createDriver } from "./driver.service.js";

/**
 * One-off import of existing drivers: only Driver Code, Driver Name and Mobile Number are read. Missing values stay empty
 * (completed later in Edit Driver). It only ever inserts, through createDriver; rows that clash or fail are reported.
 */

const HEADERS = { code: "Driver Code", name: "Driver Name", mobile: "Mobile Number" } as const;

export interface CodeRow { row: number; code: string; name: string; mobile: string }
export interface PlannedRow extends CodeRow { status: "READY" | "CONFLICT" | "INVALID"; missing: string[]; errors: string[]; notes: string[] }

export async function readDriverCodeFile(file: string): Promise<CodeRow[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error("The file has no worksheet");
  const columns: Record<string, number> = {};
  ws.getRow(1).eachCell((cell, i) => (columns[cell.text.trim().toLowerCase()] = i));
  const at = Object.fromEntries(Object.entries(HEADERS).map(([key, header]) => {
    const i = columns[header.toLowerCase()];
    if (!i) throw new Error(`Missing column: ${header}`);
    return [key, i];
  })) as Record<keyof typeof HEADERS, number>;
  const rows: CodeRow[] = [];
  ws.eachRow((r, row) => {
    if (row === 1) return;
    const text = (i: number) => r.getCell(i).text.trim();
    const v = { row, code: text(at.code), name: text(at.name), mobile: text(at.mobile) };
    if (v.code || v.name || v.mobile) rows.push(v);
  });
  return rows;
}

const input = (r: CodeRow) => ({ driverName: r.name, mobileNumber: r.mobile });

/** Read-only: classifies every row against the file itself and the saved drivers. */
export async function planDriverCodeImport(rows: CodeRow[]): Promise<PlannedRow[]> {
  const planned = rows.map((r) => {
    const code = r.code.replace(/\s+/g, "").toUpperCase();
    const v = validateDriver(input(r), ["driverType", "mobileNumber"]);
    const errors = [...v.errors];
    if (code && !/^DR-\d{4,5}$/.test(code)) errors.push(`Driver Code "${r.code}" is not in the DR-1234 format`);
    const notes = code !== r.code ? [`Driver Code "${r.code}" is saved as ${code}`] : [];
    if (!code) notes.push("No Driver Code: one is generated on import");
    const missing = [!code && HEADERS.code, !r.mobile && HEADERS.mobile].filter(Boolean) as string[];
    return { r: { ...r, code }, errors, notes, missing, digits: v.data?.mobileDigits ?? null, conflicts: [] as string[] };
  });
  for (const p of planned) {
    const others = planned.filter((o) => o !== p);
    const sameCode = p.r.code ? others.filter((o) => o.r.code === p.r.code) : [];
    const sameMobile = p.digits ? others.filter((o) => o.digits === p.digits) : [];
    if (sameCode.length) p.conflicts.push(`Driver Code ${p.r.code} is repeated in the file (row ${sameCode.map((o) => o.r.row).join(", ")})`);
    if (sameMobile.length) p.conflicts.push(`Mobile number ${p.r.mobile} is repeated in the file (row ${sameMobile.map((o) => o.r.row).join(", ")})`);
    if (p.r.code) {
      const d: any = await Driver.findOne({ driverNumber: p.r.code }).select("driverName").lean();
      if (d) p.conflicts.push(`Driver Code ${p.r.code} already exists (${d.driverName})`);
    }
    if (p.digits) {
      const d: any = await Driver.findOne({ mobileDigits: p.digits }).select("driverNumber driverName").lean();
      if (d) p.conflicts.push(`Mobile number ${p.r.mobile} already belongs to ${d.driverNumber} (${d.driverName})`);
    }
    // with neither a code nor a mobile the name is all there is to recognise a driver who is already saved (or a second run)
    if (!p.r.code && !p.digits && p.r.name) {
      const name = new RegExp(`^${p.r.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i");
      const d: any = await Driver.findOne({ driverName: name }).select("driverNumber").lean();
      if (d) p.conflicts.push(`A driver named ${p.r.name} already exists (${d.driverNumber})`);
      if (others.some((o) => !o.r.code && !o.digits && name.test(o.r.name))) p.conflicts.push(`Name ${p.r.name} is repeated in the file without a code or mobile number`);
    }
  }
  return planned.map((p) => ({
    ...p.r, missing: p.missing, notes: p.notes, errors: [...p.errors, ...p.conflicts],
    status: p.conflicts.length ? "CONFLICT" : p.errors.length ? "INVALID" : "READY",
  }));
}

export const summarize = (plan: PlannedRow[]) => ({
  total: plan.length,
  ready: plan.filter((p) => p.status === "READY").length,
  incomplete: plan.filter((p) => p.missing.length).length,
  conflicts: plan.filter((p) => p.status === "CONFLICT").length,
  invalid: plan.filter((p) => p.status === "INVALID").length,
});

/** Inserts the READY rows. Rows with their own code go first, so a generated code can never take one the file still needs. */
export async function runDriverCodeImport(plan: PlannedRow[], username: string) {
  const imported: { row: number; driverNumber: string; driverName: string }[] = [];
  const failed = plan.filter((p) => p.status !== "READY").map((p) => ({ row: p.row, name: p.name, errors: p.errors }));
  for (const p of plan.filter((x) => x.status === "READY").sort((a, b) => Number(!a.code) - Number(!b.code))) {
    try {
      const d: any = await createDriver(input(p), username, { driverNumber: p.code || null });
      imported.push({ row: p.row, driverNumber: d.driverNumber, driverName: d.driverName });
    } catch (e) {
      failed.push({ row: p.row, name: p.name, errors: [e instanceof Error ? e.message : String(e)] });
    }
  }
  return { imported, failed };
}
