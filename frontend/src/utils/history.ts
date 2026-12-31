import type { BudgetEvent, BudgetVersion } from "@/types/domain";
import type { ApprovalStatus } from "./budgetDescribe";

const time = (iso: string | undefined | null): number => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? 0 : t;
};

/** History actions that change the record itself; the others only move its availability. */
const DETAIL_ACTIONS = [
  "CREATED", "UPDATED", "BANK_UPDATED", "DRAFT_SAVED", "DRAFT_CONVERTED", "FC_UPDATED", "INSURANCE_UPDATED", "RTO_UPDATED", "POLICE_UPDATED", "PERMIT_UPDATED", "MAINTENANCE_UPDATED",
];

/**
 * Version numbers of a driver's or vehicle's edits, by history row id: 1 = the original record, then one more per save. One save of a
 * vehicle writes a row per section, so rows of the same user within a second share a version. When the creation was not recorded
 * (older data) the first edit is version 2.
 */
export function detailVersions(rows: { _id: string; action: string; username: string; createdAt: string; changes: { field: string }[] }[]): { of: Map<string, number>; latest: number } {
  const edits = rows
    .filter((r) => DETAIL_ACTIONS.includes(r.action) || (r.action === "STATUS_CHANGED" && r.changes.some((c) => c.field === "status")))
    .sort((a, b) => time(a.createdAt) - time(b.createdAt) || (a._id < b._id ? -1 : 1));
  const of = new Map<string, number>();
  let latest = ["CREATED", "DRAFT_SAVED"].includes(edits[0]?.action) ? 0 : 1; // a vehicle may start as a draft
  edits.forEach((r, i) => {
    const prev = edits[i - 1];
    if (!prev || prev.action === "CREATED" || prev.username !== r.username || time(r.createdAt) - time(prev.createdAt) > 1000) latest++;
    of.set(r._id, latest);
  });
  return { of, latest };
}

/** Latest first, by the real creation timestamp; version number only breaks ties. */
export const sortVersionsDesc = (versions: BudgetVersion[]): BudgetVersion[] =>
  [...versions].sort((a, b) => time(b.createdAt) - time(a.createdAt) || b.version - a.version);

/** Latest action first, by the real action timestamp; id (creation order) only breaks ties. */
export const sortEventsDesc = (events: BudgetEvent[]): BudgetEvent[] =>
  [...events].sort((a, b) => time(b.createdAt) - time(a.createdAt) || (a._id < b._id ? 1 : a._id > b._id ? -1 : 0));

export const APPROVAL_ACTIONS: BudgetEvent["action"][] = ["SUBMITTED", "RESUBMITTED", "APPROVED", "REJECTED"];

/** Approval history = submit / resubmit / approve / reject actions only (edits live in the version history). */
export const approvalEvents = (events: BudgetEvent[]): BudgetEvent[] =>
  sortEventsDesc(events.filter((e) => APPROVAL_ACTIONS.includes(e.action)));

export const statusAfter = (action: BudgetEvent["action"]): ApprovalStatus =>
  action === "APPROVED" ? "APPROVED" : action === "REJECTED" ? "REJECTED" : action === "SUBMITTED" || action === "RESUBMITTED" ? "PENDING" : "DRAFT";

/**
 * Status of one budget version, from the recorded history.
 * null = nothing was recorded for this version (older data): shown as "Not available", never guessed.
 */
export function versionStatus(version: number, events: BudgetEvent[]): ApprovalStatus | null {
  const mine = sortEventsDesc(events.filter((e) => e.version === version));
  return mine.length ? statusAfter(mine[0].action) : null;
}

/** When this version was last submitted / resubmitted for approval (null if it never was). */
export function versionSubmittedAt(version: number, events: BudgetEvent[]): string | null {
  const s = sortEventsDesc(events.filter((e) => e.version === version && (e.action === "SUBMITTED" || e.action === "RESUBMITTED")));
  return s.length ? s[0].createdAt : null;
}
