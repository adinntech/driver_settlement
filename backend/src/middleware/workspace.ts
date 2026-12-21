import type { NextFunction, Request, Response } from "express";
import { SettlementPayment } from "../models/SettlementPayment.js";
import { SuspenseCarryForward } from "../models/SuspenseCarryForward.js";
import { TrackingVehicle } from "../models/TrackingVehicle.js";
import { workspacesOf } from "../services/suspenseLedger.js";
import { asVertical } from "../utils/vertical.js";
import { isForeign, maskForeignProjects, runAcrossWorkspaces, runInWorkspace } from "../utils/workspace.js";

/** Last step of every JSON response: project details of the other workspace never leave the server. */
export function hideForeignProjects(_req: Request, res: Response, next: NextFunction) {
  const send = res.json.bind(res);
  res.json = (body?: unknown) => {
    maskForeignProjects(body);
    return send(body);
  };
  next();
}

/** Payment lists, exports and Monitoring: records of both workspaces. */
export const sharedPayments = (_req: Request, _res: Response, next: NextFunction) => runAcrossWorkspaces(next);

const validId = (id: string) => /^[a-f0-9]{24}$/i.test(id);
const continueIn = (type: unknown, next: NextFunction) => {
  const ws = asVertical(type);
  if (ws) runInWorkspace(ws, next);
  else next();
};

/** router.param: a payment (or carry forward) is handled in the workspace of its project, whichever one is signed in. */
export async function inPaymentWorkspace(_req: Request, _res: Response, next: NextFunction, id: string) {
  let type: unknown;
  try {
    if (validId(id)) {
      const p = await SettlementPayment.findById(id).select("projectType").lean<{ projectType: string }>();
      const m = p ? null : await SuspenseCarryForward.findById(id).select("project").lean<{ project: unknown }>();
      type = p?.projectType ?? (m && (await workspacesOf([m.project])).get(String(m.project)));
    }
  } catch (e) {
    return next(e);
  }
  continueIn(type, next);
}

/** router.param: a project vehicle of the other workspace can be read for its payments; nothing can be entered for it. */
export async function inVehicleWorkspace(req: Request, _res: Response, next: NextFunction, id: string) {
  let type: unknown;
  try {
    if (req.method === "GET" && validId(id) && (await SettlementPayment.exists({ trackingVehicle: id }))) {
      const tv = await TrackingVehicle.findById(id).select("project").setOptions({ allWorkspaces: true }).lean<{ project: unknown }>();
      const found = tv && (await workspacesOf([tv.project])).get(String(tv.project));
      if (isForeign(found)) type = found;
    }
  } catch (e) {
    return next(e);
  }
  continueIn(type, next);
}
