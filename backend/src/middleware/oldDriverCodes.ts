import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { Driver } from "../models/Driver.js";

/**
 * Display only. Every JSON object in an API response that carries a `driverNumber` also gets `oldDriverCode` (the driver's
 * historical code, or null), so every screen in every login can show it next to the Driver Number. Driver Numbers are unique,
 * so the lookup is exact. Nothing existing is changed and nothing is written; if the lookup fails, the response is sent as it was.
 */
const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype;

function collect(node: unknown, found: Record<string, unknown>[], depth = 0): void {
  if (depth > 12) return;
  if (Array.isArray(node)) { for (const x of node) collect(x, found, depth + 1); return; }
  if (!isPlain(node)) return;
  if (typeof node.driverNumber === "string" && node.driverNumber && !("oldDriverCode" in node)) found.push(node);
  for (const v of Object.values(node)) collect(v, found, depth + 1);
}

export async function addOldDriverCodes(body: unknown): Promise<unknown> {
  if (mongoose.connection.readyState !== 1) return body; // no database connection (e.g. a file built from supplied rows): nothing to look up
  const found: Record<string, unknown>[] = [];
  collect(body, found);
  if (!found.length) return body;
  const numbers = [...new Set(found.map((o) => o.driverNumber as string))];
  const rows: { driverNumber: string; oldDriverCode?: string }[] = await Driver.find({ driverNumber: { $in: numbers } }).select("driverNumber oldDriverCode").lean();
  const byNumber = new Map(rows.map((r) => [r.driverNumber, r.oldDriverCode || null]));
  for (const o of found) o.oldDriverCode = byNumber.get(o.driverNumber as string) ?? null;
  return body;
}

export function oldDriverCodes(_req: Request, res: Response, next: NextFunction) {
  const send = res.json.bind(res);
  res.json = (body?: unknown) => {
    addOldDriverCodes(body).catch(() => body).then((b) => send(b));
    return res;
  };
  next();
}

/** " (Old: DR-1234)" for a Driver Number whose driver has an old code, otherwise "". For headings of generated files. */
export async function oldCodeSuffix(driverNumber?: string | null): Promise<string> {
  if (!driverNumber) return "";
  const d: { oldDriverCode?: string } | null = await Driver.findOne({ driverNumber }).select("oldDriverCode").lean();
  return d?.oldDriverCode ? ` (Old: ${d.oldDriverCode})` : "";
}
