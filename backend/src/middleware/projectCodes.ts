import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { TrackingProject } from "../models/TrackingProject.js";
import { TrackingVehicle } from "../models/TrackingVehicle.js";

/**
 * Display only. Every JSON object in an API response (and every export row) that carries a `trackupNumber` also gets the
 * `projectCode` of its project (or null), so Project Code can be shown next to the Trackup Number everywhere.
 * The project vehicle is found by PIF Number (unique per vehicle); the Trackup Number is used only where there is no PIF.
 * Nothing existing is changed and nothing is written; one batched lookup per response.
 */
const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype;
const text = (v: unknown) => (typeof v === "string" ? v : "");

function collect(node: unknown, found: Record<string, unknown>[], depth = 0): void {
  if (depth > 12) return;
  if (Array.isArray(node)) { for (const x of node) collect(x, found, depth + 1); return; }
  if (!isPlain(node)) return;
  if (text(node.trackupNumber) && !("projectCode" in node)) found.push(node);
  for (const v of Object.values(node)) collect(v, found, depth + 1);
}

export async function addProjectCodes<T>(body: T): Promise<T> {
  if (mongoose.connection.readyState !== 1) return body; // no database connection (e.g. a file built from supplied rows)
  const found: Record<string, unknown>[] = [];
  collect(body, found);
  if (!found.length) return body;
  const pifs = [...new Set(found.map((o) => text(o.pifNumber)).filter(Boolean))];
  const trackups = [...new Set(found.filter((o) => !text(o.pifNumber)).map((o) => text(o.trackupNumber)))];
  const vehicles: { pifNumber: string; trackupNumber: string; project: unknown }[] = await TrackingVehicle.find({
    $or: [{ pifNumber: { $in: pifs } }, { trackupNumber: { $in: trackups } }],
  }).select("pifNumber trackupNumber project").setOptions({ withDeleted: true }).lean();
  const projects: { _id: unknown; projectCode?: string }[] = await TrackingProject.find({ _id: { $in: vehicles.map((v) => v.project) } })
    .select("projectCode").setOptions({ withDeleted: true }).lean();
  const codeOf = new Map(projects.map((p) => [String(p._id), p.projectCode || null]));
  const byPif = new Map(vehicles.map((v) => [v.pifNumber, codeOf.get(String(v.project)) ?? null]));
  const byTrackup = new Map(vehicles.map((v) => [v.trackupNumber, codeOf.get(String(v.project)) ?? null]));
  for (const o of found) o.projectCode = (text(o.pifNumber) ? byPif.get(text(o.pifNumber)) : byTrackup.get(text(o.trackupNumber))) ?? null;
  return body;
}

export function projectCodes(_req: Request, res: Response, next: NextFunction) {
  const send = res.json.bind(res);
  res.json = (body?: unknown) => {
    addProjectCodes(body).catch(() => body).then((b) => send(b));
    return res;
  };
  next();
}
