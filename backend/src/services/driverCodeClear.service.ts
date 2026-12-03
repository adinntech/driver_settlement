/* eslint-disable @typescript-eslint/no-explicit-any */
import { Driver, DriverHistory } from "../models/Driver.js";
import { DriverAdvance } from "../models/DriverAdvance.js";
import { VehicleAllotment } from "../models/VehicleAllotment.js";

/**
 * Correction for imported drivers who were given a generated Driver Code although the file had none: removes the code so it can be
 * entered in Edit Driver. Refused for a driver that was not imported or whose code is already used by an allotment or advance.
 */
export async function planDriverCodeClear(codes: string[]) {
  return Promise.all(codes.map(async (code) => {
    const d: any = await Driver.findOne({ driverNumber: code }).select("driverName codeImport").lean();
    let error: string | null = null;
    if (!d) error = "No driver has this code";
    else if (d.codeImport !== true) error = "Not an imported driver";
    else if ((await VehicleAllotment.exists({ $or: [{ driver: d._id }, { activeDriver: d._id }] })) || (await DriverAdvance.exists({ driver: d._id }))) error = "Already used by an allotment or advance";
    return { code, id: d ? String(d._id) : null, name: (d?.driverName ?? null) as string | null, error };
  }));
}

export async function clearDriverCodes(plan: Awaited<ReturnType<typeof planDriverCodeClear>>, username: string) {
  if (plan.some((p) => p.error)) throw new Error("Some codes cannot be cleared; nothing changed");
  for (const p of plan) {
    const r = await Driver.updateOne({ _id: p.id, driverNumber: p.code, codeImport: true }, { $unset: { driverNumber: 1 }, $set: { updatedBy: username } });
    if (r.modifiedCount !== 1) throw new Error(`${p.code} changed meanwhile; stopped there`);
    await DriverHistory.create({ driver: p.id, action: "UPDATED", username, changes: [{ field: "driverNumber", from: p.code, to: null }], reason: "Generated Driver Code removed: the import file had none" });
  }
}
