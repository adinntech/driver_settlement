import mongoose from "mongoose";
import { config } from "../config/index.js";
import { Driver } from "../models/Driver.js";
import { clearDriverCodes, planDriverCodeClear } from "../services/driverCodeClear.service.js";
import { checkedBackup } from "./checkedBackup.js";

/**
 * Removes generated Driver Codes from imported drivers (see driverCodeClear.service).
 *
 *   Preview (writes nothing):  node dist/jobs/driverCodeClear.cli.js DR-1111,DR-2222
 *   Apply (backs up first):    node dist/jobs/driverCodeClear.cli.js DR-1111,DR-2222 --confirm <database name>
 */
const [list, flag, confirm] = process.argv.slice(2);

try {
  if (!list || (flag && (flag !== "--confirm" || !confirm))) throw new Error("Usage: <code,code,...> [--confirm <database name>]");
  await mongoose.connect(config.mongoUri, { autoIndex: false, autoCreate: false });
  const db = mongoose.connection.db!;
  console.log(`Database: ${db.databaseName} (${config.env}), ${await Driver.countDocuments()} drivers`);
  const plan = await planDriverCodeClear(list.split(",").map((c) => c.trim()).filter(Boolean));
  for (const p of plan) console.log(`${p.code}  ${p.name ?? "—"}  ${p.error ?? "will be cleared"}`);
  if (!flag) console.log(`\nPreview only, nothing written. To apply, add: --confirm ${db.databaseName}`);
  else if (confirm !== db.databaseName) throw new Error(`--confirm "${confirm}" does not match the connected database "${db.databaseName}"`);
  else if (plan.some((p) => p.error)) throw new Error("Some codes cannot be cleared; nothing changed");
  else {
    const index = (await Driver.collection.indexes()).find((i) => i.name === "driverNumber_1");
    if (!index?.partialFilterExpression) throw new Error("The Driver Code index is not migrated yet: start the updated backend against this database first");
    await checkedBackup();
    await clearDriverCodes(plan, "RBP");
    console.log(`Cleared ${plan.length}; drivers without a code now: ${await Driver.countDocuments({ driverNumber: null })}`);
  }
} catch (e) {
  console.error("Driver code correction failed:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
