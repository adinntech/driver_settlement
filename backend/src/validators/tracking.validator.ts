import { parseVehicleTypes } from "../utils/vehicleTypes.js";
import { countDays } from "../utils/days.js";
import { addDaysYmd, isYmd, todayIst } from "../utils/dates.js";
import { normalizeIndianPhone } from "../utils/phone.js";
import { kmAllowanceOf, MAX_EXTRA_KM, parseKmPerDay } from "../utils/kmAllowance.js";
import { dataEntry } from "../config/dataEntry.js";

/** RSOP "Elements & Billing" dates: [key, label]. All of them must fall within the campaign. */
export const ELEMENT_DATES = [
  ["artsFileDate", "Arts File Date"], ["printingDate", "Printing Date"], ["fabricationDate", "Fabrication Date"],
  ["vehicleDeliveryDate", "Vehicle Delivery Date"], ["supportingDate", "Supporting Date"], ["invoiceDate", "Invoice Date"],
] as const;

type Obj = Record<string, unknown>;
export interface ValidationResult {
  errors: string[];
  clientName: string;
  vehicleCount: number;
  details: Obj;
  projectCode: string;
  /** One reporting location per vehicle, in vehicle order (the project's details.reportingLocations / location are derived from it). */
  vehicleLocations: string[] | null;
}

/** Campaign start date window: today back to this many days before today (future dates are not allowed). */
export const START_DATE_PAST_DAYS = 7;

/** Project Code: exactly 8 digits. */
export const PROJECT_CODE = /^\d{8}$/;

const isDate = isYmd;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const yesNo = (v: unknown) => v === "YES" || v === "NO";

export interface TrackingValidationOptions {
  /** Reference "now" (tests). */
  now?: Date;
  /** Historical imports (dev seed) may record campaigns that already started. Never set from the API. */
  allowPastStart?: boolean;
}

export function validateTracking(projectType: unknown, input: unknown, opts: TrackingValidationOptions = {}): ValidationResult {
  const errors: string[] = [];
  const today = todayIst(opts.now);
  const earliestStart = addDaysYmd(today, -START_DATE_PAST_DAYS);
  const checkStart = (v: unknown, label: string) => {
    if (!isDate(v) || opts.allowPastStart || dataEntry.enabled) return;
    if (String(v) > today) errors.push(`${label} cannot be in the future`);
    else if (String(v) < earliestStart) errors.push(`${label} cannot be more than ${START_DATE_PAST_DAYS} days in the past`);
  };
  const b = (input && typeof input === "object" ? input : {}) as Obj;
  const req = (k: string, label: string) => {
    if (!str(b[k])) errors.push(`${label} is required`);
  };
  const count = Number(projectType === "ROADSHOW" ? b.numberOfVans : b.numberOfVehicles);
  if (!Number.isInteger(count) || count < 1 || count > 100)
    errors.push("Number of vehicles must be a whole number between 1 and 100");

  const details: Obj = { ...b };
  const types = parseVehicleTypes(b.vehicleTypes, count);
  errors.push(...types.errors);
  details.vehicleTypes = types.items;
  if (projectType === "ROADSHOW") delete details.model;
  delete details.vehicleLocations; // kept apart: it belongs to the vehicles, not to the project details
  delete details.jobSheetNumber; // system-issued (the vehicle's trackupNumber): never taken from the browser
  let clientName = "";
  // Project Code (both types): exactly 8 digits, kept as text so leading zeros survive.
  const projectCode = typeof b.projectCode === "string" ? b.projectCode.trim() : "";
  if (b.projectCode === undefined || b.projectCode === null || b.projectCode === "") errors.push("Project Code is required");
  else if (!PROJECT_CODE.test(projectCode)) errors.push("Project Code must be exactly 8 digits (0-9 only)");
  else details.projectCode = projectCode;

  if (projectType === "ROADSHOW") {
    clientName = str(b.billingName);
    req("billingName", "Billing name");
    req("stateCode", "State code");
    for (const k of ["startDate", "endDate", "reportingDate"])
      if (!isDate(b[k])) errors.push(`${k} must be a valid date (YYYY-MM-DD)`);
    for (const k of [
      "artsFileDate",
      "printingDate",
      "fabricationDate",
      "vehicleDeliveryDate",
      "supportingDate",
      "invoiceDate",
    ])
      if (b[k] && !isDate(b[k])) errors.push(`${k} must be a valid date (YYYY-MM-DD)`);
    checkStart(b.startDate, "Start date");
    if (isDate(b.startDate) && isDate(b.endDate) && String(b.endDate) < String(b.startDate))
      errors.push("End date cannot be before start date");
    if (!dataEntry.enabled && isDate(b.reportingDate) && isDate(b.startDate) && isDate(b.endDate)) {
      const reporting = String(b.reportingDate);
      if (reporting < String(b.startDate) || reporting > String(b.endDate))
        errors.push("Reporting date must be within the campaign start and end dates");
    }
    // Elements & Billing dates belong to the campaign: each one lies within the campaign start and end dates.
    if (!dataEntry.enabled && isDate(b.startDate) && isDate(b.endDate))
      for (const [k, label] of ELEMENT_DATES)
        if (isDate(b[k]) && (String(b[k]) < String(b.startDate) || String(b[k]) > String(b.endDate)))
          errors.push(`${label} must be within the campaign start and end dates`);
    // Production order: arts file -> printing -> fabrication -> vehicle delivery. Supporting and invoice dates have no fixed order.
    const milestones = ["artsFileDate", "printingDate", "fabricationDate", "vehicleDeliveryDate"] as const;
    for (let i = 1; i < milestones.length; i++) {
      const previous = b[milestones[i - 1]];
      const current = b[milestones[i]];
      if (isDate(previous) && isDate(current) && String(current) < String(previous))
        errors.push(`${milestones[i]} cannot be before ${milestones[i - 1]}`);
    }
    if (!yesNo(b.sundayHalt)) errors.push("Sunday halt must be YES or NO");
    // Sunday Halt: the campaign cannot report or complete on a Sunday (historical imports are left as recorded).
    if (b.sundayHalt === "YES" && !opts.allowPastStart)
      for (const [k, label] of [["reportingDate", "Reporting date"], ["endDate", "End date"]])
        if (isDate(b[k]) && new Date(`${b[k]}T00:00:00Z`).getUTCDay() === 0) errors.push(`${label} cannot be a Sunday when Sunday Halt is Yes`);
    for (const k of ["paSystem", "mike", "tv", "promoter", "leaflet", "extraKmAllowed"])
      if (b[k] && !yesNo(b[k])) errors.push(`${k} must be YES or NO`);
    if (!Array.isArray(b.reportingLocations) || b.reportingLocations.length === 0)
      errors.push("At least one reporting location is required");
    if (b.contactNumber) {
      const phone = normalizeIndianPhone(b.contactNumber);
      if (phone) details.contactNumber = phone;
      else errors.push("Contact number must be a valid 10-digit mobile number (+91)");
    }
    if (b.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str(b.email))) errors.push("Email is invalid");
    if (isDate(b.startDate) && isDate(b.endDate) && yesNo(b.sundayHalt))
      details.numberOfDays = countDays(String(b.startDate), String(b.endDate), b.sundayHalt === "YES");
    // Extra KM is a Yes / No only: how far it will be is not known yet, so the excess is typed in the final settlement.
    // A figure (KM per day) is still accepted from older clients, only when Extra KM Allowed = YES (otherwise always 0).
    if (b.extraKmAllowed === "YES" && b.extraKmAllotted !== undefined && b.extraKmAllotted !== null && b.extraKmAllotted !== "") {
      const raw = b.extraKmAllotted;
      const n = typeof raw === "number" ? raw : typeof raw === "string" && /^\d+(\.\d{1,2})?$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
      if (!Number.isFinite(n) || n <= 0 || Math.abs(Math.round(n * 100) - n * 100) > 1e-6) errors.push("Extra KM Allotted must be a number greater than 0 (up to 2 decimals)");
      else if (n > MAX_EXTRA_KM) errors.push(`Extra KM Allotted cannot be more than ${MAX_EXTRA_KM} KM per day`);
      else details.extraKmAllotted = n;
      if (parseKmPerDay(b.kmAllotted) === null) errors.push("KM Allotted (KM per day) is required as a number when Extra KM Allowed is Yes");
    } else details.extraKmAllotted = 0;
    const allowance = kmAllowanceOf("ROADSHOW", details);
    if (allowance?.totalAllowedKm !== null && allowance?.totalAllowedKm !== undefined) details.totalAllowedKm = allowance.totalAllowedKm;
    else delete details.totalAllowedKm; // derived on the server only, never taken from the browser
  } else if (projectType === "SIGNAGE") {
    clientName = str(b.client);
    req("client", "Client");
    req("location", "Location");
    for (const k of ["date", "fromDate", "toDate"])
      if (!isDate(b[k])) errors.push(`${k} must be a valid date (YYYY-MM-DD)`);
    if (!dataEntry.enabled && isDate(b.date) && String(b.date) > today) errors.push("Date cannot be in the future");
    checkStart(b.fromDate, "From date");
    if (isDate(b.fromDate) && isDate(b.toDate) && String(b.toDate) < String(b.fromDate))
      errors.push("To date cannot be before from date");
    if (b.arrivedBudget !== undefined && b.arrivedBudget !== "" && !(Number(b.arrivedBudget) >= 0))
      errors.push("Arrived budget must be a non-negative number");
    if (b.totalDaysOfWork === undefined || b.totalDaysOfWork === "") {
      if (isDate(b.fromDate) && isDate(b.toDate))
        details.totalDaysOfWork = countDays(String(b.fromDate), String(b.toDate), false);
    } else if (!(Number(b.totalDaysOfWork) >= 1)) {
      errors.push("Total days of work must be at least 1");
    }
  } else {
    errors.push("Project type must be ROADSHOW or SIGNAGE");
  }
  // Vehicle-wise reporting location: every vehicle keeps its own. Without a list the request must have one location for all.
  let vehicleLocations: string[] | null = null;
  if (projectType === "ROADSHOW" || projectType === "SIGNAGE") {
    const road = projectType === "ROADSHOW";
    const given = b.vehicleLocations;
    if (given !== undefined && given !== null) {
      if (!Array.isArray(given) || given.length !== count) errors.push("Give a reporting location for every vehicle");
      else {
        vehicleLocations = given.map((x) => str(x));
        vehicleLocations.forEach((l, i) => {
          if (!l) errors.push(`Vehicle ${i + 1}: reporting location is required`);
          else if (l.length > 120) errors.push(`Vehicle ${i + 1}: reporting location is too long`);
        });
        const distinct = Array.from(new Set(vehicleLocations.filter(Boolean)));
        if (distinct.length) { if (road) details.reportingLocations = distinct; else details.location = distinct.join(", "); }
      }
    } else if (Number.isInteger(count) && count >= 1) {
      const one = road ? (Array.isArray(b.reportingLocations) && b.reportingLocations.length === 1 ? str(b.reportingLocations[0]) : "") : str(b.location);
      if (one) vehicleLocations = Array<string>(count).fill(one);
      else errors.push("Give a reporting location for every vehicle");
    }
  }
  return { errors, clientName, vehicleCount: count, details, projectCode, vehicleLocations };
}
