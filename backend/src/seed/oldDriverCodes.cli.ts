/**
 * `npm run old-codes [-- <file.xlsx>] [--apply]`: maps the old Driver Codes of a spreadsheet ("Driver ID No." + "Driver Name") onto the
 * drivers with the same name. Dry run by default (prints the plan); --apply writes only the empty `oldDriverCode` field of matched drivers.
 * Run it against a database deliberately: it uses the configured MONGO_URI.
 */
import mongoose from "mongoose";
import { config } from "../config/index.js";
import { connectDB } from "../db/connect.js";
import { applyOldCodes, loadOldCodePlan } from "../services/oldDriverCode.service.js";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const file = args.find((a) => !a.startsWith("--")) ?? "../assets/SIGNAGE-DRIVER LIST.xlsx";

await connectDB();
console.log(`Database: ${mongoose.connection.name} (${config.mongoUri ? "configured" : "?"}) - ${apply ? "APPLY" : "dry run"}`);
const plan = await loadOldCodePlan(file);
for (const m of plan.matched) console.log(`  match     ${m.code}  ${m.sheetName}  ->  ${m.driverNumber ?? "(no code)"} ${m.driverName}`);
for (const u of plan.unmatched) console.log(`  unmatched ${u.code}  ${u.name}`);
for (const a of plan.ambiguous) console.log(`  skipped   ${a.code}  ${a.name}  (${a.reason})`);
console.log(`${plan.matched.length} to set, ${plan.unmatched.length} unmatched, ${plan.ambiguous.length} skipped`);
if (apply) console.log(`Updated ${await applyOldCodes(plan)} driver(s)`);
await mongoose.disconnect();
