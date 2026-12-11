/* eslint-disable @typescript-eslint/no-explicit-any */
import mongoose from "mongoose";
import { Driver, DriverHistory } from "../models/Driver.js";
import { VehicleAllotment } from "../models/VehicleAllotment.js";
import { Clearance } from "../models/Clearance.js";
import { VehicleDelivery } from "../models/Delivery.js";
import { DriverAdvance } from "../models/DriverAdvance.js";
import { HistoricalSuspense } from "../models/HistoricalSuspense.js";
import { SuspenseCarryForward } from "../models/SuspenseCarryForward.js";
import { RsaPayment } from "../models/RsaPayment.js";
import { SettlementPayment } from "../models/SettlementPayment.js";
import { formatDriverNumber } from "../utils/driverNumber.js";

/**
 * One-off renumbering of every driver to DR-0001, DR-0002, ... in order of creation (createdAt, then _id; a driver without
 * createdAt is placed by the time in its _id). Only the Driver Number changes: _id, names, mobile, bank, payments and every
 * link by driver _id stay as they are. The driverNumber snapshot copied onto the records below (matched by their driver _id)
 * is updated to the new number. Append-only history / event trails are not rewritten: the old -> new mapping is kept in the
 * driver_number_migrations collection and one UPDATED history row per renumbered driver.
 * Idempotent: the mapping depends only on createdAt / _id, so a second run (or a run after an interruption) only completes
 * what is left.
 */
export const SNAPSHOT_COLLECTIONS = [
  VehicleAllotment,
  Clearance,
  VehicleDelivery,
  DriverAdvance,
  HistoricalSuspense,
  SuspenseCarryForward,
  RsaPayment,
  SettlementPayment,
] as const;

const MAPPING_COLLECTION = "driver_number_migrations";
const REASON = "Driver Number reassigned in order of creation (sequential numbering)";

export interface MappingRow { id: string; driverName: string; createdAt: string | null; from: string | null; to: string }

export async function planDriverNumberMigration() {
  const drivers: any[] = await Driver.find({}).select("driverNumber driverName createdAt").lean();
  const at = (d: any) => (d.createdAt instanceof Date ? d.createdAt.getTime() : (d._id as mongoose.Types.ObjectId).getTimestamp().getTime());
  drivers.sort((a, b) => at(a) - at(b) || String(a._id).localeCompare(String(b._id)));
  const mapping: MappingRow[] = drivers.map((d, i) => ({
    id: String(d._id), driverName: d.driverName, createdAt: d.createdAt instanceof Date ? d.createdAt.toISOString() : null, from: d.driverNumber ?? null, to: formatDriverNumber(i + 1),
  }));
  const missingCreatedAt = mapping.filter((m) => !m.createdAt);
  const byTime = new Map<string, MappingRow[]>();
  for (const m of mapping) if (m.createdAt) byTime.set(m.createdAt, [...(byTime.get(m.createdAt) ?? []), m]);
  const duplicateCreatedAt = [...byTime.values()].filter((g) => g.length > 1);
  return { mapping, changes: mapping.filter((m) => m.from !== m.to), missingCreatedAt, duplicateCreatedAt };
}

/** Snapshot records whose driverNumber differs from the driver's planned number. */
export async function staleSnapshotCounts(mapping: MappingRow[]) {
  const out: Record<string, number> = {};
  for (const c of SNAPSHOT_COLLECTIONS) {
    let n = 0;
    for (const m of mapping) n += await c.collection.countDocuments({ driver: new mongoose.Types.ObjectId(m.id), driverNumber: { $ne: m.to } });
    out[c.collection.collectionName] = n;
  }
  return out;
}

export async function applyDriverNumberMigration(plan: Awaited<ReturnType<typeof planDriverNumberMigration>>, username: string) {
  const db = mongoose.connection.db!;
  const log = db.collection(MAPPING_COLLECTION);
  const oid = (id: string) => new mongoose.Types.ObjectId(id);
  // 1. Keep the original number of every driver before anything changes ($setOnInsert: a re-run never overwrites it).
  for (const m of plan.mapping)
    await log.updateOne({ _id: oid(m.id) } as any, { $setOnInsert: { from: m.from, to: m.to, driverName: m.driverName, createdAt: new Date() } }, { upsert: true });
  // 2. Move the drivers that change to a temporary value first, so a new number never clashes with an old one still in use.
  for (const m of plan.changes)
    await Driver.collection.updateOne({ _id: oid(m.id), driverNumber: { $ne: m.to } }, { $set: { driverNumber: `TMP-${m.id}` } });
  // 3. Final numbers.
  let renumbered = 0;
  for (const m of plan.mapping) {
    const r = await Driver.collection.updateOne({ _id: oid(m.id), driverNumber: { $ne: m.to } }, { $set: { driverNumber: m.to, updatedBy: username } });
    renumbered += r.modifiedCount;
  }
  // 4. Driver history: one row per renumbered driver (autoKey makes it once only, even across re-runs).
  const originals = new Map((await log.find({}).toArray()).map((r: any) => [String(r._id), r.from as string | null]));
  for (const m of plan.mapping) {
    const from = originals.has(m.id) ? originals.get(m.id)! : m.from;
    if (from === m.to) continue;
    try {
      await DriverHistory.create({ driver: m.id, action: "UPDATED", username, changes: [{ field: "driverNumber", from, to: m.to }], reason: REASON, autoKey: `driverNumberSeq:${m.id}` });
    } catch (e) {
      if ((e as { code?: number })?.code !== 11000) throw e;
    }
  }
  // 5. driverNumber snapshots on records linked by driver _id (written directly: only this one field changes).
  const snapshots: Record<string, number> = {};
  for (const c of SNAPSHOT_COLLECTIONS) {
    let n = 0;
    for (const m of plan.mapping) n += (await c.collection.updateMany({ driver: oid(m.id), driverNumber: { $ne: m.to } }, { $set: { driverNumber: m.to } })).modifiedCount;
    snapshots[c.collection.collectionName] = n;
  }
  const left = await Driver.countDocuments({ driverNumber: /^TMP-/ });
  if (left) throw new Error(`${left} drivers still have a temporary number; run the migration again`);
  return { renumbered, snapshots };
}
