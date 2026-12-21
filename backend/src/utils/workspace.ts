/* eslint-disable @typescript-eslint/no-explicit-any */
import { AsyncLocalStorage } from "node:async_hooks";
import type { Schema, Query } from "mongoose";
import { AppError } from "./AppError.js";
import { asVertical, verticalLabel, type Vertical } from "./vertical.js";

/**
 * Workspace = the vertical (Signage or Roadshow) chosen at sign-in. It is part of the signed token, so it cannot be changed by a
 * request; `authenticate` runs the rest of the request inside it. Projects and everything raised for them belong to one workspace
 * (enforced for every read and update by hideDeleted() in models/DeletedProject.ts); vehicles, drivers,
 * payment records and advances are shared.
 * Outside a request (schedulers, CLIs, seeds) there is no workspace and nothing is filtered.
 */
const store = new AsyncLocalStorage<Vertical>();
export const runInWorkspace = <T>(workspace: Vertical, fn: () => T): T => store.run(workspace, fn);
/** Payments, settlements and their history are common to both workspaces: these requests read across them. */
export const runAcrossWorkspaces = <T>(fn: () => T): T => store.run(undefined as unknown as Vertical, fn);
export const currentWorkspace = (): Vertical | undefined => store.getStore();

/** A project type that belongs to the other workspace. */
export const isForeign = (projectType: unknown): boolean => {
  const ws = currentWorkspace();
  return !!ws && !!asVertical(projectType) && projectType !== ws;
};

/** Search condition on a vehicle's / driver's current project: only a project of this workspace may be found by its details. */
export const ownProject = (): Record<string, unknown> => {
  const ws = currentWorkspace();
  return ws ? { "availability.project.projectType": { $in: [ws, null] } } : {};
};

/**
 * For business records that have no project (notifications): they carry the `workspace` they were raised in.
 * `untagged` = the workspaces that also see records saved before workspaces existed.
 */
export function scopeToWorkspace(schema: Schema, untagged: readonly Vertical[]) {
  schema.pre(["find", "findOne", "countDocuments", "distinct", "findOneAndUpdate", "updateOne", "updateMany"], function (this: Query<unknown, unknown>) {
    const ws = currentWorkspace();
    if (ws && !(this.getOptions() as { allWorkspaces?: boolean }).allWorkspaces) this.and([{ workspace: untagged.includes(ws) ? { $in: [ws, null] } : ws }]);
  });
}

/**
 * A vehicle / driver held by a project of the other workspace: its details can be edited here, its allocation cannot. True = leave the
 * saved availability as it is (the form sent the allocation back untouched, its project hidden); any other availability is refused.
 */
export function keepsForeignAllocation(input: any, prev: any, what: "vehicle" | "driver"): boolean {
  if (input === undefined || input === null || prev?.status !== "IN_USE" || !isForeign(prev.project?.projectType)) return false;
  if (input.status === "IN_USE" && !input.project?.pifNumber && !input.project?.trackupNumber) return true;
  throw new AppError(`This ${what} is in use in the ${verticalLabel(prev.project.projectType)} workspace; its availability can only be changed there`, 409);
}

// ---------------------------------------------------------------- responses

const isPlain = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype;
/** What a workspace may know about a project of the other one: that it holds the vehicle / driver. */
const VISIBLE = ["projectType", "vehicle", "vehicleNo"];
const PROJECT_CHANGES = ["projectName", "clientName", "trackupNumber", "pifNumber", "projectStart", "projectEnd", "projectFromDate", "projectToDate", "location", "projectRemarks"];

/**
 * Hides the project details of the other workspace on shared vehicles and drivers (current allocation and history), in place.
 * Every project block carries its projectType, so this also covers any response that would include one by mistake.
 */
export function maskForeignProjects(node: unknown, depth = 0): void {
  if (!currentWorkspace() || depth > 12) return;
  if (Array.isArray(node)) { for (const x of node) maskForeignProjects(x, depth + 1); return; }
  if (!isPlain(node)) return;
  if (Array.isArray(node.changes)) maskHistoryRow(node);
  if (isForeign(node.projectType)) {
    for (const k of Object.keys(node)) if (!VISIBLE.includes(k)) node[k] = null;
    node.projectName = `${verticalLabel(node.projectType)} workspace`;
    return;
  }
  for (const v of Object.values(node)) maskForeignProjects(v, depth + 1);
}

/** A change from one project to another can cross workspaces: each side is hidden by its own project type. */
function maskHistoryRow(row: Record<string, any>) {
  const type = row.changes.find((c: any) => c?.field === "projectType");
  const from = isForeign(type ? type.from : row.project?.projectType);
  const to = isForeign(type ? type.to : row.project?.projectType);
  if (!from && !to) return;
  for (const c of row.changes) {
    if (!PROJECT_CHANGES.includes(c?.field)) continue;
    if (from) c.from = null;
    if (to) c.to = null;
  }
  if (row.reason) row.reason = null; // "Allotted to <project> (<trackup>, <pif>)"
}
