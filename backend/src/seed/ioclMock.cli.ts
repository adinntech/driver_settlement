/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * `npm run seed:iocl`: DEV ONLY, the 34 vehicles of the IOCL statement of 14-11-2026, each On Road with a mock driver on one of two mock
 * projects (Roadshow / Signage) whose campaign covers that date, so the statement's lines match a project and a driver.
 * Everything goes through the application services. Additive and re-runnable: nothing existing is changed or deleted.
 */
import mongoose from "mongoose";
import { config } from "../config/index.js";
import { connectDB } from "../db/connect.js";
import { VehicleAllotment } from "../models/VehicleAllotment.js";
import { allotVehicle } from "../services/allotment.service.js";
import { createTracking } from "../services/tracking.service.js";
import { addDays, todayYmd } from "../validators/vehicle.validator.js";
import { assertDevOnly, ensureBudget, ensureClearance, ensureDriver, ensureVehicle, initIndexes, loadActors, Tally } from "./devSeed.js";
import type { DriverSpec, VehicleSpec } from "./devSeed.data.js";
import { allottedNow } from "./devSeed.data.js";

const NUMBERS = [
  "TN58BH5459", "TN58BB7093", "TN58BB6845", "TN58BK3049", "TN58BP0984", "TN58BM6512", "TN58BM6554", "TN58BH9895", "TN58BQ9556", "TN58BM9178", "TN58BL2470", "TN58BM9364",
  "TN58BL2430", "TN58BM6574", "TN58BK3080", "TN58BB8811", "TN58BL2412", "TN58BL4280", "TN58BL2497", "TN58BK8129", "TN58BM9389", "TN58BL2480", "TN58BM9603", "TN58BL2468",
  "TN58BM7146", "TN58BL4240", "TN58BK8121", "TN58BK3052", "TN58BF4227", "TN58BP0830", "TN58BL2437", "TN58BP0721", "TN58BM6570", "TN58BF4210",
];
const FROM = "2026-11-10", TO = "2027-01-20";
const PER_PROJECT = NUMBERS.length / 2;
const CITIES = ["Madurai", "Dindigul", "Chennai", "Salem", "Trichy"];
const FIRST = ["Alagar", "Balamurugan", "Chinnasamy", "Durai", "Ezhil", "Ganapathy", "Iyappan", "Jagan", "Karuppasamy", "Lingam", "Muthu", "Nagaraj", "Pandi", "Ramu", "Sekar", "Thangam", "Veeran"];
const pad = (n: number) => String(n).padStart(2, "0");

const vehicles: VehicleSpec[] = NUMBERS.map((vehicleNo, i) => ({
  key: `IV${pad(i + 1)}`, vehicleNo, make: "Tata", model: "Ace Gold", type: "Centre Portion Without Roof", year: 2023, purchaseDate: "2023-06-15", currentRunning: 5000 + i * 211, totalRunning: 20000 + i * 613,
  stepney: "Good", battery: "Good", fcDays: 200 + i, insuranceDays: 220 + i, permitDays: 300, specification: "Mock of an IOCL statement vehicle", state: "AVAILABLE",
}));
const drivers: DriverSpec[] = NUMBERS.map((_, i) => {
  const name = `${FIRST[i % 17]} ${i < 17 ? "Mock" : "Mock Raj"}`;
  return {
    key: `I${pad(i + 1)}`, name, type: i % 4 === 0 ? "ACTING_DRIVER" : "COMPANY_DRIVER", mobile: `90000300${pad(i)}`, licence: `TN99202000300${pad(i)}`, licenceType: "LMV + Transport",
    licenceExpiry: addDays(todayYmd(), 300 + i * 10), salary: 700 + (i % 5) * 25, address: `${i + 1}, IOCL Mock Street, Madurai 625001`,
    bank: { accountName: name, bankName: "Indian Bank", accountNumber: `5000030000${pad(i)}`, ifsc: "IDIB000C001" }, state: "AVAILABLE",
  };
});
const locations = Array.from({ length: PER_PROJECT }, (_, i) => CITIES[i % CITIES.length]);
const vehicleTypes = [{ code: "CENTRE_NO_ROOF", quantity: PER_PROJECT }];
const PROJECTS = [
  { projectType: "ROADSHOW", requestId: "mock:iocl:road:v1", details: {
    projectCode: "99000061", vehicleTypes, billingName: "IOCL Mock Roadshow", stateCode: "33", numberOfVans: PER_PROJECT, startDate: FROM, endDate: TO, reportingDate: FROM, sundayHalt: "NO",
    reportingLocations: CITIES, vehicleLocations: locations, reportingPerson: "Mock Coordinator", contactNumber: "98400 00000", kmAllotted: "80 KM per day", extraKmAllowed: "NO",
  } },
  { projectType: "SIGNAGE", requestId: "mock:iocl:sign:v1", details: {
    projectCode: "99000062", vehicleTypes, date: FROM, client: "IOCL Mock Signage", location: "Madurai", numberOfVehicles: PER_PROJECT, arrivedBudget: 500000, fromDate: FROM, toDate: TO,
    briefWorkDetails: "Mock signage work", siteDetails: "Mock sites",
  } },
];

try {
  assertDevOnly(); // before any connection is opened
  await connectDB();
  console.log(`Adding the IOCL statement's vehicles to "${mongoose.connection.name}"`);
  await initIndexes();
  const a = await loadActors();
  const t = new Tally();
  for (const [p, spec] of PROJECTS.entries()) {
    const project: any = await createTracking(a.RSOP, spec, { allowPastStart: true });
    for (let i = 0; i < PER_PROJECT; i++) {
      const n = p * PER_PROJECT + i;
      const tv = project.vehicles[i];
      const driver = await ensureDriver(drivers[n], a.RBP, t);
      const vehicle = await ensureVehicle(vehicles[n], a.RBP, t);
      await ensureBudget({
        v1: { mileage: 12, kmPerDay: 80, salaryPerDay: drivers[n].salary, foodPerDay: 250, haltFood: 0, from: "Madurai", to: locations[i], upDownValue: 2000, tolls: [["Mock Toll Plaza", 120]] }, end: "APPROVED",
      }, tv, project, a, t);
      if (!(await VehicleAllotment.exists({ trackingVehicle: tv._id }))) {
        await allotVehicle({
          ...allottedNow(), pifNumber: tv.pifNumber, vehicleId: String(vehicle._id), driverId: String(driver._id), remarks: "IOCL mock allotment",
          expectedReleaseDate: TO, expectedReleaseTime: "21:00", nextAvailableDate: addDays(TO, 1), nextAvailableTime: "09:00",
        }, a.RBP.username);
        t.add("allotments", true);
      } else t.add("allotments", false);
      await ensureClearance({ outcome: "APPROVE", deliver: "Mock handover at depot" }, tv, a, t);
    }
  }
  console.log("Created:", t.created);
  console.log("Already there:", t.existing);
} catch (e) {
  console.error(`\nIOCL mock seed failed (${config.env}): ${e instanceof Error ? e.stack : String(e)}`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
