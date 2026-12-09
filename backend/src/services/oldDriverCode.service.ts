/* eslint-disable @typescript-eslint/no-explicit-any */
import ExcelJS from "exceljs";
import { Driver } from "../models/Driver.js";

/**
 * Old (historical) Driver Codes. They come from a spreadsheet with the columns "Driver ID No." (old code) and "Driver Name" and are
 * stored on the driver as `oldDriverCode`, for display only: it is never the Driver No (driverNumber), never generated and never unique.
 * Drivers are matched by NAME only (never by the code), and only when exactly one driver and exactly one old code fit.
 */

/** Names compare case-insensitively with runs of spaces / hyphens / dots / underscores treated as one space. Prefixes are never stripped. */
export const normalizeDriverName = (s: unknown): string => String(s ?? "").toUpperCase().replace(/[\s\-_.]+/g, " ").trim();

export interface OldCodeRow { code: string; name: string }

/** Reads the sheet's rows. The same name + code repeated (one row per location) collapses to one entry. */
export async function readOldCodeRows(file: string): Promise<OldCodeRow[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const ws = wb.worksheets[0];
  if (!ws) return [];
  const head: Record<string, number> = {};
  ws.getRow(1).eachCell((c, i) => { head[String(c.value ?? "").trim().toLowerCase()] = i; });
  const ci = head["driver id no."];
  const ni = head["driver name"];
  if (!ci || !ni) throw new Error('The sheet needs the columns "Driver ID No." and "Driver Name"');
  const seen = new Set<string>();
  const out: OldCodeRow[] = [];
  ws.eachRow((r, i) => {
    if (i === 1) return;
    const code = String(r.getCell(ci).value ?? "").trim().toUpperCase();
    const name = String(r.getCell(ni).value ?? "").replace(/\s+/g, " ").trim();
    if (!code || !name) return;
    const k = `${normalizeDriverName(name)}|${code}`;
    if (!seen.has(k)) { seen.add(k); out.push({ code, name }); }
  });
  return out;
}

export interface OldCodePlan {
  matched: { driverId: string; driverNumber: string | null; driverName: string; sheetName: string; code: string }[];
  unmatched: OldCodeRow[]; // no driver has this name
  ambiguous: (OldCodeRow & { reason: string })[]; // several drivers share the name, or the name has several old codes
}

/** Pure: which driver gets which code. Drivers that already hold an old code are left alone. */
export function planOldCodes(rows: OldCodeRow[], drivers: { _id: unknown; driverNumber?: string | null; driverName: string; oldDriverCode?: string | null }[]): OldCodePlan {
  const plan: OldCodePlan = { matched: [], unmatched: [], ambiguous: [] };
  const codesByName = new Map<string, Set<string>>();
  for (const r of rows) codesByName.set(normalizeDriverName(r.name), (codesByName.get(normalizeDriverName(r.name)) ?? new Set()).add(r.code));
  const byName = new Map<string, typeof drivers>();
  for (const d of drivers) byName.set(normalizeDriverName(d.driverName), [...(byName.get(normalizeDriverName(d.driverName)) ?? []), d]);
  for (const r of rows) {
    const key = normalizeDriverName(r.name);
    if ((codesByName.get(key)?.size ?? 0) > 1) { plan.ambiguous.push({ ...r, reason: "the same name has different old codes in the sheet" }); continue; }
    const found = byName.get(key) ?? [];
    if (!found.length) { plan.unmatched.push(r); continue; }
    if (found.length > 1) { plan.ambiguous.push({ ...r, reason: `${found.length} drivers have this name` }); continue; }
    const d = found[0];
    if (d.oldDriverCode) { if (d.oldDriverCode !== r.code) plan.ambiguous.push({ ...r, reason: `driver already has old code ${d.oldDriverCode}` }); continue; }
    plan.matched.push({ driverId: String(d._id), driverNumber: d.driverNumber ?? null, driverName: d.driverName, sheetName: r.name, code: r.code });
  }
  return plan;
}

/** Writes only `oldDriverCode`, only where it is still empty, without touching updatedAt or any other field. */
export async function applyOldCodes(plan: OldCodePlan): Promise<number> {
  let n = 0;
  for (const m of plan.matched) {
    const r = await Driver.updateOne({ _id: m.driverId, oldDriverCode: { $exists: false } }, { $set: { oldDriverCode: m.code } }, { timestamps: false });
    n += r.modifiedCount;
  }
  return n;
}

export async function loadOldCodePlan(file: string): Promise<OldCodePlan> {
  const drivers: any[] = await Driver.find({}).select("driverNumber driverName oldDriverCode").lean();
  return planOldCodes(await readOldCodeRows(file), drivers);
}
