import mongoose from "mongoose";
import { formatBytes, runBackup } from "../services/backup.service.js";
import { collectionCounts, verifyBackup } from "../services/goLiveWipe.service.js";

/** A full backup, restored into a temporary database and compared; throws unless both succeed. */
export async function checkedBackup() {
  const db = mongoose.connection.db!;
  const r = await runBackup();
  if (r.status !== "SUCCESS") throw new Error(`Backup ${r.status}: ${r.errors.join("; ")}. Nothing changed.`);
  console.log(`Backup OK: ${r.fileName} (${formatBytes(r.size)})${r.bucket ? `, Space: ${r.bucket}/${r.key}` : ""}, local: ${r.localPath}`);
  const scratch = mongoose.connection.useDb(`${db.databaseName.slice(0, 30)}_verify_${Date.now()}`).db!;
  const checked = await verifyBackup(r.localPath, scratch, await collectionCounts(db));
  console.log(`Backup verified by restoring it: ${checked.documents} documents`);
}
