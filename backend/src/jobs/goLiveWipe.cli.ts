import mongoose from "mongoose";
import { config } from "../config/index.js";
import { formatBytes, runBackup } from "../services/backup.service.js";
import { KEEP, collectionCounts, verifyBackup, wipeOperationalData } from "../services/goLiveWipe.service.js";

/**
 * Go-live wipe: deletes every document in every collection EXCEPT users (logins stay). Counters go too, so every number
 * (Job Sheet, PIF, PAY-, settlement, DSE) starts again from 1. Indexes are kept (deleteMany, not drop).
 *
 *   Dry run (default, changes nothing):  npm run golive:wipe
 *   Wipe:                                npm run golive:wipe -- --confirm <database name>
 *   Production image:                    node dist/jobs/goLiveWipe.cli.js [--confirm <database name>]
 *
 * A full backup is taken first and restored into a temporary database to check it; if either fails, nothing is deleted.
 * Nobody may be using the app while it runs: a write made after the backup fails the check.
 */
const i = process.argv.indexOf("--confirm");
const confirm = i > 0 ? process.argv[i + 1] : undefined;

try {
  await mongoose.connect(config.mongoUri);
  const db = mongoose.connection.db!;
  const counts = await collectionCounts(db);
  console.log(`Database: ${db.databaseName} on ${mongoose.connection.host}:${mongoose.connection.port}`);
  for (const [n, c] of Object.entries(counts)) console.log(`  ${KEEP.has(n) ? "KEEP " : "WIPE "} ${n} (${c} documents)`);

  if (confirm === undefined) {
    console.log(`\nDry run only. To wipe, run again with: --confirm ${db.databaseName}`);
  } else if (confirm !== db.databaseName) {
    console.error(`\n--confirm "${confirm}" does not match the connected database "${db.databaseName}". Nothing deleted.`);
    process.exitCode = 1;
  } else if (!counts.users) {
    console.error("\nNo users in this database, so it is not the live one. Nothing deleted.");
    process.exitCode = 1;
  } else {
    console.log("\nTaking a backup first...");
    const r = await runBackup();
    if (r.status !== "SUCCESS") {
      console.error(`Backup ${r.status}: ${r.errors.join("; ")}. Nothing deleted.`);
      process.exitCode = 1;
    } else {
      console.log(`Backup OK: ${r.fileName} (${formatBytes(r.size)})${r.bucket ? `, Space: ${r.bucket}/${r.key}` : ""}, local: ${r.localPath}`);
      const scratch = mongoose.connection.useDb(`${db.databaseName.slice(0, 30)}_verify_${Date.now()}`).db!;
      const checked = await verifyBackup(r.localPath, scratch, await collectionCounts(db));
      console.log(`Backup verified by restoring it: ${checked.documents} documents`);
      const users = async () => JSON.stringify(await db.collection("users").find().sort({ _id: 1 }).toArray());
      const before = await users();
      for (const [n, c] of Object.entries(await wipeOperationalData(db))) console.log(`  wiped ${n}: ${c}`);
      const left = Object.entries(await collectionCounts(db)).filter(([n, c]) => !KEEP.has(n) && c);
      if (left.length || (await users()) !== before) throw new Error(`Check after the wipe failed: ${left.map(([n, c]) => `${n}=${c}`).join(", ") || "users changed"}`);
      console.log(`Done. Every other collection is empty; users unchanged: ${counts.users}`);
    }
  }
} catch (e) {
  console.error("Go-live wipe failed:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
