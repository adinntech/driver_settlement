/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * `npm run seed:expiring`: DEV ONLY, on-road campaigns for the Expiring Campaigns page: one per card (5, 4, 3, 2, 1 day, ends today, last
 * hours with a running countdown) and one per state (halted, completed, delay waiting for RSOM, delay approved), in both verticals.
 * Everything goes through the application services. Additive and re-runnable: fixed keys, nothing existing is changed or deleted.
 * Dates count from the day of the first run.
 */
import mongoose from "mongoose";
import { config } from "../config/index.js";
import { connectDB } from "../db/connect.js";
import { CampaignExtension } from "../models/CampaignExtension.js";
import { VehicleAllotment } from "../models/VehicleAllotment.js";
import { allotVehicle, extendAllotment } from "../services/allotment.service.js";
import { confirmCompletion, decideDelay, requestExtension } from "../services/campaignExtension.service.js";
import { haltCampaign } from "../services/campaignHalt.service.js";
import { createTracking } from "../services/tracking.service.js";
import { istNowAt } from "../validators/availability.validator.js";
import { addDays, todayYmd } from "../validators/vehicle.validator.js";
import { assertDevOnly, ensureBudget, ensureClearance, ensureDriver, ensureVehicle, initIndexes, loadActors, Tally } from "./devSeed.js";
import { allottedNow } from "./devSeed.data.js";

type State = "HALTED" | "COMPLETED" | "DELAY_PENDING" | "DELAY_APPROVED";
interface Mock { type: "ROADSHOW" | "SIGNAGE"; client: string; place: string; driver: string; left: number; state?: State } // left: days to the end date, -1 = ended yesterday
const MOCKS: Mock[] = [
  { type: "ROADSHOW", client: "Mock Aavin Dairy", place: "Madurai", driver: "Mock Arun Kumar", left: 5 },
  { type: "ROADSHOW", client: "Mock Britannia", place: "Salem", driver: "Mock Bala Ganesh", left: 4 },
  { type: "ROADSHOW", client: "Mock Cavin Care", place: "Trichy", driver: "Mock Chandru M", left: 3 },
  { type: "ROADSHOW", client: "Mock Dabur", place: "Erode", driver: "Mock Dinesh Raja", left: 2 },
  { type: "ROADSHOW", client: "Mock Emami", place: "Vellore", driver: "Mock Elango S", left: 1 },
  { type: "ROADSHOW", client: "Mock Fortune Oil", place: "Chennai", driver: "Mock Faizal Khan", left: 0 },
  { type: "ROADSHOW", client: "Mock Godrej", place: "Coimbatore", driver: "Mock Gopi Nath", left: -1 },
  { type: "ROADSHOW", client: "Mock Himalaya", place: "Theni", driver: "Mock Hari Haran", left: 3, state: "HALTED" },
  { type: "ROADSHOW", client: "Mock Idhayam", place: "Karur", driver: "Mock Ilango P", left: 1, state: "COMPLETED" },
  { type: "SIGNAGE", client: "Mock Jos Alukkas", place: "Tirunelveli", driver: "Mock Jegan R", left: 5 },
  { type: "SIGNAGE", client: "Mock Kalyan Silks", place: "Dindigul", driver: "Mock Kannan V", left: 4, state: "DELAY_PENDING" },
  { type: "SIGNAGE", client: "Mock Lalitha Jewels", place: "Thanjavur", driver: "Mock Logesh T", left: 2, state: "DELAY_APPROVED" },
  { type: "SIGNAGE", client: "Mock MRF Tyres", place: "Hosur", driver: "Mock Mani Maran", left: 1 },
  { type: "SIGNAGE", client: "Mock Nippon Paint", place: "Nagercoil", driver: "Mock Naveen K", left: -1 },
];
const COUNTDOWN_MS = 3 * 3_600_000;

try {
  assertDevOnly(); // before any connection is opened
  await connectDB();
  console.log(`Adding expiring campaigns to "${mongoose.connection.name}"`);
  await initIndexes();
  const a = await loadActors();
  const t = new Tally();
  const today = todayYmd();
  for (const [i, m] of MOCKS.entries()) {
    const n = String(i + 1).padStart(2, "0");
    const road = m.type === "ROADSHOW";
    const [from, to] = [addDays(today, -8), addDays(today, m.left)];
    const driver: any = await ensureDriver({
      key: `EXPD${n}`, name: m.driver, type: "COMPANY_DRIVER", mobile: `90000771${n}`, licence: `TN58202000771${n}`, licenceType: "LMV + Transport", licenceExpiry: addDays(today, 700), salary: 800, address: m.place,
      bank: { accountName: m.driver, bankName: "IOB", accountNumber: `0797010000771${n}`, ifsc: "IOBA0000797" }, state: "AVAILABLE",
    }, a.RBP, t);
    const vehicle: any = await ensureVehicle({
      key: `EXPV${n}`, vehicleNo: `TN58EX71${n}`, make: "Tata", model: "Ace Gold", type: road ? "L Model Box Roof" : "Centre Portion Without Roof", year: 2024, purchaseDate: "2024-06-15", currentRunning: 5000, totalRunning: 20000,
      stepney: "Good", battery: "Good", fcDays: 300, insuranceDays: 300, permitDays: 300, specification: "Mock: expiring campaigns", state: "AVAILABLE",
    }, a.RBP, t);
    const project: any = await createTracking(a.RSOP, {
      projectType: m.type, requestId: `mock:expiring:${n}:v1`,
      details: road ? {
        projectCode: `771000${n}`, billingName: m.client, stateCode: "33", numberOfVans: 1, vehicleTypes: [{ code: "L_BOX_ROOF", quantity: 1 }], innovationModel: "2 Sided LED Van", sundayHalt: "NO",
        startDate: from, endDate: to, reportingDate: from, reportingLocations: [m.place], vehicleLocations: [m.place], reportingPerson: "Mock Person", contactNumber: "98400 00000", email: "mock@example.com", address: m.place,
        kmAllotted: "90 KM per day", extraKmAllowed: "NO", timing: "9 Hours", paSystem: "YES", mike: "YES", tv: "NO", promoter: "YES", leaflet: "YES", otherElements: "Mock",
        artsFileDate: from, printingDate: from, fabricationDate: from, vehicleDeliveryDate: from, supportingDate: from, invoiceDate: to,
      } : {
        projectCode: `771000${n}`, vehicleTypes: [{ code: "CENTRE_NO_ROOF", quantity: 1 }], date: addDays(from, -3), client: m.client, location: m.place, numberOfVehicles: 1, arrivedBudget: 50000,
        fromDate: from, toDate: to, briefWorkDetails: "Mock expiring campaign", siteDetails: m.place,
      },
    }, { allowPastStart: true });
    const tv = project.vehicles[0];
    const tvId = String(tv._id);
    await ensureBudget({ v1: { mileage: 9, kmPerDay: 90, salaryPerDay: 800, foodPerDay: 300, haltFood: 500, from: "Chennai", to: m.place, upDownValue: 2000, tolls: [["Mock Toll Plaza", 120]] }, end: "APPROVED" }, tv, project, a, t);
    // ended yesterday: allotted then, with a Next Available time 3 hours from now, so a countdown runs at any time of any day
    const over = m.left < 0;
    const [nextDate, nextTime] = istNowAt(new Date(Date.now() + COUNTDOWN_MS)).split("T");
    const existing: any = await VehicleAllotment.findOne({ trackingVehicle: tvId }).sort({ createdAt: -1 }).lean();
    if (existing) {
      t.add("allotments", false);
      if (over && existing.status === "ACTIVE") {
        await extendAllotment(String(existing._id), { nextAvailableDate: nextDate, nextAvailableTime: nextTime, reason: "Mock: countdown restarted" }, a.RBP.username);
        console.log(`${m.client}: countdown restarted, until ${nextDate} ${nextTime}`);
      }
      continue; // its state was set on the first run
    }
    await allotVehicle({
      ...(over ? { allottedDate: addDays(today, -1), allottedTime: "10:00", nextAvailableDate: nextDate, nextAvailableTime: nextTime } : allottedNow()),
      pifNumber: tv.pifNumber, vehicleId: String(vehicle._id), driverId: String(driver._id), remarks: "Mock allotment",
    }, a.RBP.username, over ? new Date(`${addDays(today, -1)}T10:05:00+05:30`) : undefined);
    t.add("allotments", true);
    await ensureClearance({ outcome: "APPROVE", deliver: "Mock handover" }, tv, a, t);
    const al: any = await VehicleAllotment.findOne({ trackingVehicle: tvId }).lean();
    if (m.state === "HALTED") await haltCampaign(String(al._id), { haltDate: today, reason: "Mock: rain" }, a.RBP.username);
    if (m.state === "COMPLETED") await confirmCompletion(tvId, a.RBP.username);
    if (m.state?.startsWith("DELAY")) {
      await requestExtension(tvId, { type: "VEHICLE_DELAY", toDate: addDays(to, 2), reason: "Mock: night travel not possible" }, a.RBP.username);
      const r: any = await CampaignExtension.findOne({ trackingVehicle: tvId, open: true }).lean();
      if (m.state === "DELAY_APPROVED") await decideDelay(String(r._id), true, {}, a.RSOM.username);
    }
    console.log(`${m.type} ${tv.pifNumber} ${m.client}: ends ${to}${m.state ? ` (${m.state})` : ""} -> ${al.status}`);
  }
  console.log("Created:", t.created, "\nAlready there:", t.existing);
} catch (e) {
  console.error(`\nExpiring campaigns seed failed (${config.env}): ${e instanceof Error ? e.stack : String(e)}`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
