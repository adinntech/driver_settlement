/**
 * `npm run seed:fleet`: 30 extra drivers and 30 extra fleet vehicles (not allotted to any project), through the
 * application services. Additive and re-runnable: drivers are matched by mobile, vehicles by number.
 */
import mongoose from "mongoose";
import { config } from "../config/index.js";
import { connectDB } from "../db/connect.js";
import { addDays, todayYmd } from "../validators/vehicle.validator.js";
import { assertDevOnly, ensureDriver, ensureVehicle, initIndexes, loadActors, Tally } from "./devSeed.js";
import type { DriverSpec, VehicleSpec } from "./devSeed.data.js";

const d = (n: number) => addDays(todayYmd(), n);
const pad = (n: number, w = 2) => String(n).padStart(w, "0");

const FIRST = ["Karthik", "Murugan", "Selvam", "Raja", "Siva", "Vijay", "Ashok", "Senthil", "Kumaran", "Ravi", "Suresh", "Mohan", "Prakash", "Rajesh", "Velu"];
const LAST = ["Pandian", "Natarajan"];
const BANKS = [["Indian Bank", "IDIB000C001"], ["Canara Bank", "CNRB0000901"], ["HDFC Bank", "HDFC0000123"]];
const drivers: DriverSpec[] = Array.from({ length: 30 }, (_, i) => {
  const name = `${FIRST[i % 15]} ${LAST[Math.floor(i / 15)]}`;
  const [bankName, ifsc] = BANKS[i % 3];
  return {
    key: `F${pad(i + 1)}`, name, type: i % 4 === 0 ? "ACTING_DRIVER" : "COMPANY_DRIVER", mobile: `90000200${pad(i)}`,
    licence: `TN99202000200${pad(i)}`, licenceType: "LMV + Transport", licenceExpiry: d(150 + i * 25), salary: 760 + (i % 5) * 30, address: `${i + 1}, Fleet Nagar, Madurai 625001`,
    bank: { accountName: name, bankName, accountNumber: `4000020000${pad(i)}`, ifsc },
    state: i >= 24 && i < 27 ? "NOT_AVAILABLE" : i >= 27 ? "INACTIVE" : "AVAILABLE",
  };
});

const MODELS = [["Tata", "Ace Gold"], ["Tata", "Ultra T.19"], ["Mahindra", "Supro"], ["Eicher", "Pro 2059"], ["Ashok Leyland", "Bada Dost"]];
const TYPES = ["Centre Portion Without Roof", "Centre Portion Triangle Roof", "L Model Box Roof"];
const vehicles: VehicleSpec[] = Array.from({ length: 30 }, (_, i) => ({
  key: `FV${pad(i + 1)}`, vehicleNo: `TN99FL${2001 + i}`, make: MODELS[i % 5][0], model: MODELS[i % 5][1], type: TYPES[i % 3],
  year: 2020 + (i % 5), purchaseDate: `${2020 + (i % 5)}-03-10`, currentRunning: 3000 + i * 257, totalRunning: 15000 + i * 1103, stepney: "Good", battery: i % 7 === 0 ? "Weak" : "Good",
  fcDays: i % 10 === 0 ? -5 : 45 + i * 7, insuranceDays: i % 12 === 0 ? 20 : 120 + i * 4, permitDays: 365, specification: "Mock fleet vehicle",
  state: i >= 24 && i < 27 ? "ISSUE" : i >= 27 ? "DRAFT" : "AVAILABLE",
}));

try {
  assertDevOnly(); // before any connection is opened
  await connectDB();
  console.log(`Adding fleet mock data to "${mongoose.connection.name}"`);
  await initIndexes();
  const a = await loadActors();
  const t = new Tally();
  for (const s of drivers) await ensureDriver(s, a.RBP, t);
  for (const s of vehicles) await ensureVehicle(s, a.RBP, t);
  console.log("Created:", t.created);
  console.log("Already there:", t.existing);
} catch (e) {
  console.error(`\nFleet mock seed failed (${config.env}): ${e instanceof Error ? e.stack : String(e)}`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
