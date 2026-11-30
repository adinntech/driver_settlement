import type mongoose from "mongoose";
import { restoreDatabase, type DumpStats } from "./backup.service.js";

type Db = NonNullable<typeof mongoose.connection.db>;

/** Logins (password hashes and roles) live here; everything else is operational data. */
export const KEEP = new Set(["users"]);

export async function collectionCounts(db: Db): Promise<Record<string, number>> {
  const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !n.startsWith("system.")).sort();
  const out: Record<string, number> = {};
  for (const n of names) out[n] = await db.collection(n).countDocuments();
  return out;
}

/**
 * Restores the backup file into an empty scratch database and compares it, collection by collection, with the live counts.
 * Any difference (unreadable file, missing documents, data written since the backup) throws. The scratch database is dropped.
 */
export async function verifyBackup(file: string, scratch: Db, live: Record<string, number>): Promise<DumpStats> {
  if (Object.keys(await collectionCounts(scratch)).length) throw new Error(`Scratch database ${scratch.databaseName} is not empty`);
  try {
    const stats = await restoreDatabase(file, scratch);
    const restored = await collectionCounts(scratch);
    const differ = [...new Set([...Object.keys(live), ...Object.keys(restored)])].filter((n) => (live[n] ?? 0) !== (restored[n] ?? 0));
    if (differ.length) throw new Error(`Restored backup differs from the live database in: ${differ.join(", ")}`);
    return stats;
  } finally {
    await scratch.dropDatabase();
  }
}

/** Empties every collection except the kept ones (deleteMany, so indexes stay). Returns what was deleted. */
export async function wipeOperationalData(db: Db): Promise<Record<string, number>> {
  const deleted: Record<string, number> = {};
  for (const n of Object.keys(await collectionCounts(db)).filter((x) => !KEEP.has(x))) deleted[n] = (await db.collection(n).deleteMany({})).deletedCount;
  return deleted;
}
