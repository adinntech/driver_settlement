import mongoose from "mongoose";

/**
 * Indexes from when every vehicle had its own Trackup and Display number. Left in place they would reject vehicles that share a
 * Trackup Number, and (displayNumber) every second vehicle saved without the removed field. Only indexes are changed: existing
 * records keep their numbers. Safe to run on every start.
 */
const OBSOLETE: [collection: string, index: string][] = [
  ["trackingvehicles", "trackupNumber_1"],
  ["trackingvehicles", "displayNumber_1"],
  ["vehicles", "availability.project.trackupNumber_1"],
];

/** Unique indexes that now have to skip records without the field (imported drivers may have no mobile number or Driver Code yet). */
const NOW_PARTIAL: [collection: string, index: string][] = [["drivers", "mobileDigits_1"], ["drivers", "driverNumber_1"]];

/**
 * Runs on its own connection, BEFORE the application connects: Mongoose builds the new (non-unique) trackupNumber_1 index as
 * soon as it connects, which would fail while the old unique index of the same name still exists.
 */
export async function migrateIndexes(uri: string): Promise<void> {
  const conn = await mongoose.createConnection(uri).asPromise();
  try {
    const db = conn.db!;
    for (const [name, index] of [...OBSOLETE, ...NOW_PARTIAL]) {
      if (!(await db.listCollections({ name }).toArray()).length) continue;
      const found = (await db.collection(name).indexes()).find((i) => i.name === index);
      if (!found?.unique || (name === "drivers" && found.partialFilterExpression)) continue; // already migrated (re-created by the model as a plain or partial index)
      await db.collection(name).dropIndex(index).catch((e: { codeName?: string }) => {
        if (e.codeName !== "IndexNotFound") throw e; // another process dropped it first
      });
    }
  } finally {
    await conn.close();
  }
}
