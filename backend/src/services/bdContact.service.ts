/* eslint-disable @typescript-eslint/no-explicit-any */
import ExcelJS from "exceljs";
import { BdContact } from "../models/CampaignExtension.js";
import { AppError } from "../utils/AppError.js";

const text = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "");
const SAFE = /^[^<>\u0000-\u001f\u007f]+$/u; // eslint-disable-line no-control-regex -- rejects control characters
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const view = (b: any) => ({ _id: String(b._id), name: b.name as string, employeeCode: (b.employeeCode ?? null) as string | null, email: (b.email ?? null) as string | null });

export function validEmployeeCode(v: unknown): string {
  const code = text(v).toUpperCase();
  if (!code) throw new AppError("Employee code is required", 400);
  if (!/^[A-Z0-9][A-Z0-9/_-]{0,29}$/.test(code)) throw new AppError("Employee code is invalid", 400);
  return code;
}

export async function searchBd(q: string) {
  const term = q.trim();
  const rx = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  const rows = await BdContact.find({ active: true, ...(term ? { $or: [{ name: rx }, { employeeCode: rx }, { email: rx }] } : {}) }).sort({ name: 1, _id: 1 }).limit(20).lean();
  return rows.map(view);
}

const duplicate = (e: any): never => {
  if (e?.code === 11000) throw new AppError(/email/.test(String(e.message)) ? "This email is already in the BD list" : "This employee code already belongs to another BD", 409);
  throw e;
};

export async function createBd(input: unknown, username: string) {
  const b = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const name = text(b.name);
  if (!name) throw new AppError("BD name is required", 400);
  if (name.length > 100 || !SAFE.test(name)) throw new AppError("BD name is invalid", 400);
  const employeeCode = validEmployeeCode(b.employeeCode);
  const email = text(b.email).toLowerCase();
  if (email && (email.length > 150 || !EMAIL.test(email))) throw new AppError("Email is invalid", 400);
  const doc: any = await BdContact.create({ name, employeeCode, ...(email ? { email } : {}), createdBy: username }).catch(duplicate);
  return view(doc);
}

/** The chosen BD. One imported without an employee code gets it here, once; a saved code is never changed. */
export async function resolveBd(id: unknown, code: unknown) {
  if (typeof id !== "string" || !/^[a-f0-9]{24}$/i.test(id)) throw new AppError("Select the BD", 400);
  const bd: any = await BdContact.findOne({ _id: id, active: true }).lean();
  if (!bd) throw new AppError("BD not found", 404);
  if (bd.employeeCode) return view(bd);
  const employeeCode = validEmployeeCode(code);
  const saved: any = await BdContact.findOneAndUpdate({ _id: id, employeeCode: { $exists: false } }, { $set: { employeeCode } }, { returnDocument: "after" }).lean().catch(duplicate);
  return view(saved ?? (await BdContact.findById(id).lean()));
}

export async function readBdFile(file: string) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error("The file has no worksheet");
  const col: Record<string, number> = {};
  ws.getRow(1).eachCell((c, i) => (col[c.text.trim().toLowerCase()] = i));
  col.email ??= col["email address"];
  if (!col.name || !col.email) throw new Error("The file needs the columns NAME and Email (or Email Address)");
  const rows: { row: number; name: string; email: string; active: boolean }[] = [];
  const skipped: string[] = [];
  ws.eachRow((r, row) => {
    if (row === 1) return;
    const name = text(r.getCell(col.name).text);
    const email = text(r.getCell(col.email).text).toLowerCase();
    if (!name && !email) return;
    if (!name || !SAFE.test(name) || !EMAIL.test(email)) return void skipped.push(`row ${row}: name or email is missing or invalid`);
    rows.push({ row, name, email, active: !col.status || /^active$/i.test(text(r.getCell(col.status).text)) });
  });
  return { rows, skipped };
}

/** Inserts the people not in the list yet (by email). Existing entries, with the codes RBP gave them, are left as they are. */
export async function importBd(rows: { name: string; email: string; active: boolean }[], username: string) {
  let added = 0;
  for (const r of rows) {
    const u = await BdContact.updateOne({ email: r.email }, { $setOnInsert: { name: r.name, email: r.email, active: r.active, createdBy: username } }, { upsert: true });
    added += u.upsertedCount;
  }
  return { added, existing: rows.length - added };
}
