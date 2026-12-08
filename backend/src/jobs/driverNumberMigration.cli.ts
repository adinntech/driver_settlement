import mongoose from "mongoose";
import { config } from "../config/index.js";
import { Driver } from "../models/Driver.js";
import { applyDriverNumberMigration, planDriverNumberMigration, staleSnapshotCounts } from "../services/driverNumberMigration.service.js";
import { checkedBackup } from "./checkedBackup.js";

/**
 * Renumbers every driver DR-0001, DR-0002, ... in order of creation (see driverNumberMigration.service).
 *
 *   Dry run (writes nothing):  npm run drivers:renumber
 *   Apply (backs up first):    npm run drivers:renumber -- --confirm <database name>
 */
const [flag, confirm] = process.argv.slice(2);

try {
  if (flag && (flag !== "--confirm" || !confirm)) throw new Error("Usage: [--confirm <database name>]");
  await mongoose.connect(config.mongoUri, { autoIndex: false, autoCreate: false });
  const db = mongoose.connection.db!;
  console.log(`Database: ${db.databaseName} (${config.env}), ${await Driver.countDocuments()} drivers`);
  const plan = await planDriverNumberMigration();
  for (const m of plan.mapping) console.log(`${(m.from ?? "(none)").padEnd(12)} -> ${m.to.padEnd(8)} ${m.createdAt ?? "no createdAt"}  ${m.driverName}`);
  console.log(`\n${plan.changes.length} of ${plan.mapping.length} drivers change number`);
  if (plan.missingCreatedAt.length) console.log(`Without createdAt (placed by the time in their _id): ${plan.missingCreatedAt.map((m) => `${m.to} ${m.driverName}`).join(", ")}`);
  for (const g of plan.duplicateCreatedAt) console.log(`Same createdAt ${g[0].createdAt} (ordered by _id): ${g.map((m) => `${m.to} ${m.driverName}`).join(", ")}`);
  console.log("Snapshot records to update:", await staleSnapshotCounts(plan.mapping));
  if (!flag) console.log(`\nDry run, nothing written. To apply, add: --confirm ${db.databaseName}`);
  else if (confirm !== db.databaseName) throw new Error(`--confirm "${confirm}" does not match the connected database "${db.databaseName}"`);
  else {
    const index = (await Driver.collection.indexes()).find((i) => i.name === "driverNumber_1");
    if (!index?.unique || !index.partialFilterExpression) throw new Error("The Driver Number index is not migrated yet: start the updated backend against this database first");
    await checkedBackup();
    const r = await applyDriverNumberMigration(plan, "SYSTEM");
    console.log(`Renumbered ${r.renumbered} drivers; snapshot records updated:`, r.snapshots);
  }
} catch (e) {
  console.error("Driver number migration failed:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
