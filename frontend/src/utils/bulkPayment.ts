import type { Attachment } from "@/types/domain";
import { dataEntry } from "./dataEntry";
/**
 * Bulk Payment (RBP and RSA, On Road Vehicles): one ordinary Daily Vehicle Payment per line; a selected vehicle has one line or more
 * (several payments of the same day). Every reason except Food needs a typed reason and a bill. Each line is posted to the existing
 * endpoint. The server resolves vehicle, driver and campaign, applies its usual rules and sends each one to RSOM.
 */
export const BULK_REASONS = ["Fuel", "Food", "Toll", "Travel", "Permit", "Service", "Others"] as const;

export interface BulkForm { reason: string; amount: string; date: string; description: string; attachments?: Attachment[] }
export interface BulkVehicle { projectType?: string | null; trackingVehicle: string; pifNumber: string; projectCode?: string | null; trackupNumber: string; vehicleNo: string | null; driverName: string | null }
/** What is typed for one payment of a vehicle in the popup table. */
export interface BulkLine { reason: string; amount: string; description: string; attachments?: Attachment[] }
export type BulkEntry = BulkVehicle & BulkLine;
export interface BulkResult { trackingVehicle: string; pifNumber: string; reason: string; ok: boolean; message: string }

function lineError(f: BulkLine): string | null {
  if (!(BULK_REASONS as readonly string[]).includes(f.reason)) return "Select a payment reason";
  const amount = f.amount.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(amount) || !(Number(amount) > 0) || Number(amount) > 99_999_999.99) return "Enter an amount greater than zero (up to 2 decimals)";
  if (f.reason !== "Food" && !f.description.trim()) return `Enter the reason for the ${f.reason} payment`;
  if (/[<>]/.test(f.description)) return "Reason contains invalid characters";
  if (!dataEntry.enabled && f.reason !== "Food" && !f.attachments?.length) return `Attach the bill (image or PDF) of the ${f.reason} payment`;
  return null;
}

/** Every row is checked before anything is sent; the message names the vehicle. */
export function bulkError(entries: BulkEntry[], date: string): string | null {
  if (!entries.length) return "Select at least one vehicle";
  if (!date) return "Select the payment date";
  for (const [i, e] of entries.entries()) {
    const problem = lineError(e);
    if (!problem) continue;
    const nth = entries.slice(0, i + 1).filter((x) => x.trackingVehicle === e.trackingVehicle).length;
    const several = entries.filter((x) => x.trackingVehicle === e.trackingVehicle).length > 1;
    return `PIF ${e.pifNumber}${several ? ` (payment ${nth})` : ""}: ${problem}`;
  }
  return null;
}

/** Added in paise; blank or unfinished amounts count as zero. */
export const bulkTotal = (lines: BulkLine[]) => lines.reduce((s, l) => s + (Math.round(Number(l.amount) * 100) || 0), 0) / 100;

/** Fuel and Food go in the same fields as on the individual form; the other reasons are expense lines. */
export function bulkBody(f: BulkForm, idempotencyKey: string) {
  const amount = f.amount.trim();
  const remark = f.description.trim();
  const line =
    f.reason === "Fuel" ? { dieselEntries: [{ amount, ...(dataEntry.enabled ? { date: f.date } : {}) }] }
    : f.reason === "Food" ? { foodAmount: amount }
    : { expenses: [{ optionKey: f.reason.toUpperCase(), amount, ...(remark ? { description: remark } : {}) }] };
  return { fromDate: f.date, toDate: f.date, idempotencyKey, bulk: true, ...(remark ? { remark } : {}), ...(f.attachments?.length ? { attachments: f.attachments } : {}), ...line };
}

/** One at a time; a refused payment never stops the others. `batch` makes a repeated request of one popup a server replay. */
export async function submitBulk(entries: BulkEntry[], date: string, batch: string, post: (path: string, body: unknown) => Promise<unknown>, extra: Record<string, string> = {}): Promise<BulkResult[]> {
  const results: BulkResult[] = [];
  const sent = new Map<string, number>(); // the lines of one vehicle each have their own submission key
  for (const { trackingVehicle, pifNumber, reason, amount, description, attachments } of entries) {
    const n = (sent.get(trackingVehicle) ?? 0) + 1;
    sent.set(trackingVehicle, n);
    try {
      const p = (await post(`/settlements/projects/${trackingVehicle}/daily`, { ...bulkBody({ reason, amount, description, attachments, date }, `bulk-${batch}-${trackingVehicle}-${n}`), ...extra })) as { paymentNumber?: string } | null;
      results.push({ trackingVehicle, pifNumber, reason, ok: true, message: p?.paymentNumber ?? "Submitted" });
    } catch (e) {
      results.push({ trackingVehicle, pifNumber, reason, ok: false, message: e instanceof Error ? e.message : "Request failed" });
    }
  }
  return results;
}
