import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import mongoose from "mongoose";
import { config } from "../config/index.js";
import { Driver } from "../models/Driver.js";
import { checkedBackup } from "./checkedBackup.js";
import { planDriverCodeImport, readDriverCodeFile, runDriverCodeImport, summarize } from "../services/driverCodeImport.service.js";

/**
 * Imports Driver Code, Driver Name and Mobile Number from an Excel file. Inserts only; no login accounts.
 *
 *   Preview (default, writes nothing):  npm run drivers:import -- <file.xlsx>
 *   Backup + restore check, no import:  npm run drivers:import -- <file.xlsx> --backup
 *   Import (backs up and checks first): npm run drivers:import -- <file.xlsx> --confirm <database name>
 *   Production image:                   node dist/jobs/driverImport.cli.js <file.xlsx> [--backup | --confirm <database name>]
 */
const [file, flag, confirm] = process.argv.slice(2);

try {
  if (!file || (flag && flag !== "--backup" && (flag !== "--confirm" || !confirm))) throw new Error("Usage: <file.xlsx> [--backup | --confirm <database name>]");
  // a preview must not create collections or indexes
  await mongoose.connect(config.mongoUri, { autoIndex: false, autoCreate: false });
  const db = mongoose.connection.db!;
  console.log(`Database: ${db.databaseName} on ${mongoose.connection.host}:${mongoose.connection.port} (${config.env}), ${await Driver.countDocuments()} drivers`);
  console.log(`File: ${file}, SHA-256 ${createHash("sha256").update(await readFile(file)).digest("hex")}`);
  const plan = await planDriverCodeImport(await readDriverCodeFile(file));
  for (const p of plan) console.log(`row ${p.row}  ${p.status}  ${p.code || "(no code)"}  ${p.name}  ${p.mobile || "(no mobile)"}${[...p.errors, ...p.notes].map((m) => `\n         - ${m}`).join("")}`);
  console.log(summarize(plan));

  if (!flag) console.log(`\nPreview only, nothing written. Back up with --backup, import with --confirm ${db.databaseName}`);
  else if (flag === "--backup") await checkedBackup();
  else if (confirm !== db.databaseName) throw new Error(`--confirm "${confirm}" does not match the connected database "${db.databaseName}"`);
  else {
    const index = (await Driver.collection.indexes().catch(() => [])).find((i) => i.name === "mobileDigits_1");
    if (!index?.partialFilterExpression) throw new Error("The drivers mobile index is not migrated yet: start the updated backend against this database first");
    await checkedBackup();
    const before = await Driver.countDocuments();
    const r = await runDriverCodeImport(plan, "RBP");
    for (const d of r.imported) console.log(`imported row ${d.row}: ${d.driverNumber ?? "(no code)"} ${d.driverName}`);
    for (const f of r.failed) console.log(`NOT imported row ${f.row} ${f.name}: ${f.errors.join("; ")}`);
    const after = await Driver.countDocuments();
    const found = await Driver.countDocuments({ codeImport: true, _id: { $in: r.imported.map((d) => d.id) } });
    console.log(`Imported ${r.imported.length}, not imported ${r.failed.length}, drivers ${before} -> ${after}, verified in the database ${found}`);
    if (r.failed.length || found !== r.imported.length || after - before !== r.imported.length) process.exitCode = 1;
  }
} catch (e) {
  console.error("Driver import failed:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
