/* eslint-disable @typescript-eslint/no-explicit-any */
import { SettlementPayment } from "../models/SettlementPayment.js";

const paise = (rupees: unknown) => Math.round(Number(rupees ?? 0) * 100);

export interface ClosingSource { sourceId: string; reference: string; fromDate?: string | null; toDate?: string | null; pifNumber: string; vehicleNo: string | null; amount: number; workspace?: string }

/**
 * A driver's pending closing balance is what their saved (not rejected) Final Settlements with a negative Net Amount leave unpaid: |net|
 * of each, less what later Final Settlements of the same driver have already adjusted against it (`data.previousClosing.sources`). It is
 * read from the settlements themselves, per driver, never copied: a re-save, edit or resubmit of a settlement (`exceptId`) sees its own
 * adjustment as still open, so nothing is deducted twice, and rejecting one releases what it took.
 */
async function adjustedByOthers(driver: string, ids: string[], exceptId?: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!ids.length) return out;
  const takers: any[] = await SettlementPayment.find({ driver, category: "FINAL", status: { $ne: "REJECTED" }, "data.previousClosing.sources.sourceId": { $in: ids }, ...(exceptId ? { _id: { $ne: exceptId } } : {}) })
    .select("data.previousClosing.sources").setOptions({ withDeleted: true }).lean();
  for (const t of takers) for (const s of t.data.previousClosing.sources) out.set(s.sourceId, (out.get(s.sourceId) ?? 0) + paise(s.amount));
  return out;
}

/**
 * `before` is the first day of the settlement that would recover the balance (its earning period, YYYY-MM-DD). Only settlements whose earning
 * period ended before it are offered, oldest earning period first: a later period's negative balance is never taken from an earlier one,
 * whatever the creation, submission or edit times say. Without `before` every open balance is listed (reporting only).
 */
export async function openClosingSources(driver: string, exceptId?: string, before?: string | null): Promise<{ sources: ClosingSource[]; total: number }> {
  const rows: any[] = await SettlementPayment.find({ driver, category: "FINAL", status: { $ne: "REJECTED" }, amount: { $lt: 0 }, ...(exceptId ? { _id: { $ne: exceptId } } : {}) })
    .select("paymentNumber pifNumber vehicleNo projectType amount createdAt fromDate toDate").setOptions({ withDeleted: true }).lean();
  const finals = rows
    .filter((f) => !before || !f.toDate || f.toDate < before)
    .sort((a, b) => String(a.fromDate ?? "").localeCompare(String(b.fromDate ?? "")) || String(a.toDate ?? "").localeCompare(String(b.toDate ?? "")) || new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  const taken = await adjustedByOthers(driver, finals.map((f) => String(f._id)), exceptId);
  const sources = finals
    .map((f) => ({ sourceId: String(f._id), reference: f.paymentNumber as string, fromDate: (f.fromDate ?? null) as string | null, toDate: (f.toDate ?? null) as string | null, pifNumber: f.pifNumber ?? "", vehicleNo: f.vehicleNo ?? null, workspace: f.projectType as string, amount: (-paise(f.amount) - (taken.get(String(f._id)) ?? 0)) / 100 }))
    .filter((s) => s.amount > 0);
  return { sources, total: sources.reduce((s, x) => s + paise(x.amount), 0) / 100 };
}

/** What later settlements have adjusted against this settlement's own balance (it may not be lowered below that). */
export async function adjustedFrom(driver: string, id: string): Promise<number> {
  return (await adjustedByOthers(driver, [id], id)).get(id) ?? 0;
}

/** Splits an adjustment over the open sources, oldest first. */
export function allocateClosing(sources: ClosingSource[], adjustP: number): ClosingSource[] {
  let left = adjustP;
  const out: ClosingSource[] = [];
  for (const s of sources) {
    const part = Math.min(left, paise(s.amount));
    if (part <= 0) continue;
    left -= part;
    out.push({ ...s, amount: part / 100 });
  }
  return out;
}
