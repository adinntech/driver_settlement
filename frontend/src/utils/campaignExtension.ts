import type { Attachment } from "../types/domain";

/** Expiring Campaigns: mirrors of the server's checks (backend/src/services/campaignExtension.service.ts decides). */
export type ExtensionType = "CAMPAIGN_EXTENDED" | "VEHICLE_DELAY";
export const EXTENSION_LABEL: Record<ExtensionType, string> = { CAMPAIGN_EXTENDED: "CAMPAIGN EXTENDED", VEHICLE_DELAY: "VEHICLE DELAY" };
export const MAX_PROOF_MB = 1;

const STATUS: Record<string, string> = {
  DELAY_PENDING: "Waiting for RSOM to approve the delay", DELAY_REJECTED: "Delay rejected by RSOM", BUDGET_REQUIRED: "Add the extra budget", BUDGET_PENDING: "Budget waiting for RSOM",
  BUDGET_REJECTED: "Budget rejected by RSOM: correct it", APPROVED: "Approved", CANCELLED: "Cancelled",
};
export const extensionStatusText = (s: string): string => STATUS[s] ?? s;
export const nextDay = (ymd: string): string => new Date(Date.parse(`${ymd}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

export interface ExtensionForm {
  type: ExtensionType | ""; billing: "BILLABLE" | "FOC" | ""; bdId: string; bdEmployeeCode: string; proof: Attachment | null; reason: string; attachments: Attachment[]; toDate: string;
}
export function extensionErrors(f: ExtensionForm, currentEnd: string, codeMissing: boolean): string[] {
  const e: string[] = [];
  if (!f.type) return ["Choose Campaign Extend or Vehicle Delay"];
  if (f.type === "CAMPAIGN_EXTENDED") {
    if (!f.billing) e.push("Choose Billable or FOC");
    if (!f.bdId) e.push("Select the BD");
    else if (codeMissing && !f.bdEmployeeCode.trim()) e.push("Employee code is required");
    if (!f.proof) e.push("Proof of Extension (PDF) is required");
  } else if (!f.reason.trim()) e.push("Delay reason is required");
  if (!f.toDate) e.push("Select the new end date");
  else if (f.toDate <= currentEnd) e.push("The new end date must be after the current end date");
  return e;
}

/** Fired after Complete / Extend / Cancel so the sidebar count updates at once. */
export const EXPIRING_CHANGED = "rbp-expiring-changed";

/** Time left of a campaign: 1-5 days ("ends today" counts as 1), HOURS = the end date is over and it completes by itself soon. */
export type Stage = 5 | 4 | 3 | 2 | 1 | "HOURS";
export const STAGES: Stage[] = [5, 4, 3, 2, 1, "HOURS"];
export interface AutoComplete { at: string; from: string | null }
export function stageOf(r: { daysLeft: number | null; autoComplete?: AutoComplete }): Stage | null {
  if (r.autoComplete) return "HOURS";
  return r.daysLeft === null || r.daysLeft < 0 || r.daysLeft > 5 ? null : (Math.max(r.daysLeft, 1) as Stage);
}
/** Complete is offered from one day before the end date (the server checks it too). */
export const canComplete = (r: { daysLeft: number | null }): boolean => r.daysLeft !== null && r.daysLeft <= 1;
/** 4-5 days green, 2-3 yellow, 1 day and the last hours red. */
export const stageTone = (s: Stage): "green" | "yellow" | "red" => (s === "HOURS" || s === 1 ? "red" : s <= 3 ? "yellow" : "green");
export const stageText = (daysLeft: number): string => (daysLeft === 0 ? "Ends today" : `${daysLeft} day${daysLeft === 1 ? "" : "s"} left`);

/** "02:59:59". The 3 hours are working hours: until they start (9:30 AM) the clock stands at 03:00:00. */
export function countdown(a: AutoComplete, now: number): { text: string; waiting: boolean } {
  const waiting = !!a.from && now < Date.parse(a.from);
  const s = Math.max(0, Math.floor((Date.parse(a.at) - (waiting ? Date.parse(a.from!) : now)) / 1000));
  return { text: [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, "0")).join(":"), waiting };
}

/** Budget "+": the saved amount plus the extra one, without floating point noise. */
export const addAmount = (value: string, extra: string): string => String(Math.round(((Number(value) || 0) + (Number(extra) || 0)) * 100) / 100);
