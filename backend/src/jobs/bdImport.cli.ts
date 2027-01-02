import mongoose from "mongoose";
import { config } from "../config/index.js";
import { BdContact } from "../models/CampaignExtension.js";
import { importBd, readBdFile } from "../services/bdContact.service.js";

/**
 * Imports the BD list (columns NAME, Email, Status) used by Campaign Extend. Inserts only; safe to repeat.
 *   Preview:          npm run bd:import -- <file.xlsx>
 *   Import:           npm run bd:import -- <file.xlsx> --confirm <database name>
 *   Production image: node dist/jobs/bdImport.cli.js <file.xlsx> [--confirm <database name>]
 */
const [file, flag, confirm] = process.argv.slice(2);
try {
  if (!file || (flag && (flag !== "--confirm" || !confirm))) throw new Error("Usage: <file.xlsx> [--confirm <database name>]");
  const { rows, skipped } = await readBdFile(file);
  await mongoose.connect(config.mongoUri, { autoIndex: false, autoCreate: false });
  const name = mongoose.connection.db!.databaseName;
  console.log(`Database: ${name}; file rows: ${rows.length}, skipped: ${skipped.length}`);
  for (const s of skipped) console.log(`  ${s}`);
  if (!flag) console.log(`Preview only, nothing written. Import with --confirm ${name}`);
  else if (confirm !== name) throw new Error(`--confirm "${confirm}" does not match the connected database "${name}"`);
  else {
    await BdContact.createIndexes();
    const r = await importBd(rows, "IMPORT");
    console.log(`Added ${r.added}, already there ${r.existing}, total ${await BdContact.countDocuments()}`);
  }
} catch (e) {
  console.error("BD import failed:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
