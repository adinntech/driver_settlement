/* eslint-disable @typescript-eslint/no-explicit-any */
import { recordBankVersion } from "./driverBankVersion.service.js";
import { asVertical } from "../utils/vertical.js";
import { keepsForeignAllocation, ownProject } from "../utils/workspace.js";
import { Driver, DriverHistory, DRIVER_AVAILABILITY_STATUSES } from "../models/Driver.js";
import { VehicleAllotment } from "../models/VehicleAllotment.js";
import { validateDriver, type DriverData } from "../validators/driver.validator.js";
import { createWithDriverNumber } from "../utils/driverNumber.js";
import { attachmentUrl } from "./storage.service.js";
import { AppError } from "../utils/AppError.js";
import { diffVehicle, type Change } from "../validators/vehicle.validator.js";
import { validateDriverAvailability, type DriverAvailabilityData } from "../validators/driverAvailability.validator.js";
import { driverAvailabilityHistory, linkDriverProject, storedDriverAvailability } from "./driverAvailability.service.js";
import { dataEntry } from "../config/dataEntry.js";

const validId = (id: string) => /^[a-f0-9]{24}$/i.test(id);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isDup = (e: unknown) => (e as { code?: number })?.code === 11000;

/** Computed on read: the attachment's public url is never stored. */
const withUrl = (d: any) => ({ ...d, attachment: d.attachment ? { ...d.attachment, url: attachmentUrl(d.attachment) } : null });

/** Friendly duplicate messages (the unique indexes are the final guard). */
async function duplicateCheck(data: DriverData, exceptId?: string, oldCodeChanged = true) {
  const not = exceptId ? { _id: { $ne: exceptId } } : {};
  const byMobile: any = data.mobileDigits ? await Driver.findOne({ mobileDigits: data.mobileDigits, ...not }).select("driverNumber").lean() : null;
  if (byMobile) throw new AppError(`A driver with mobile number ${data.mobileNumber} already exists (${byMobile.driverNumber})`, 409);
  if (data.oldDriverCode && oldCodeChanged) {
    const byOld: any = await Driver.findOne({ oldDriverCode: new RegExp(`^${esc(data.oldDriverCode)}$`, "i"), ...not }).select("driverNumber driverName").lean();
    if (byOld) throw new AppError(`A driver with Old Driver Code ${data.oldDriverCode} already exists (${byOld.driverNumber ?? byOld.driverName})`, 409);
  }
  if (data.licenceKey) {
    const byLic: any = await Driver.findOne({ licenceKey: data.licenceKey, ...not }).select("driverNumber").lean();
    if (byLic) throw new AppError(`A driver with licence number ${data.licenceNumber} already exists (${byLic.driverNumber})`, 409);
  }
}
function dupError(e: unknown): AppError | null {
  const kp = (e as { keyPattern?: Record<string, unknown> })?.keyPattern ?? {};
  if (!isDup(e)) return null;
  if ("mobileDigits" in kp) return new AppError("A driver with this mobile number already exists", 409);
  if ("driverNumber" in kp) return new AppError("A driver with this Driver Number already exists", 409);
  if ("licenceKey" in kp) return new AppError("A driver with this licence number already exists", 409);
  return null;
}

/**
 * Once a driver is saved its details are locked (on an imported driver a blank one can still be filled in, once): only the bank details (and the operational Status / availability, which other
 * workflows manage) can change. Every other field sent in an update must equal the saved value, or the update is refused.
 * (Production mode only: in data entry mode every detail can be edited.)
 */
export const LOCKED_DRIVER_FIELDS = [
  ["driverName", "Name"], ["driverType", "Driver type"], ["address", "Address"], ["mobileNumber", "Mobile number"],
  ["licenceNumber", "Licence number"], ["licenceType", "Licence type"], ["licenceExpiryDate", "Licence expiry date"],
  ["attachment", "Attachment"], ["salary", "Salary"],
] as const;

/** The saved driver as an update request would send it, so a bank-only request validates against the stored details. */
const asInput = (d: any) => ({
  driverName: d.driverName, oldDriverCode: d.oldDriverCode, driverType: d.driverType, address: d.address, mobileNumber: d.mobileNumber, accountName: d.accountName,
  accountNumber: d.accountNumber, ifscCode: d.ifscCode, bankName: d.bankName, licenceNumber: d.licenceNumber, licenceType: d.licenceType,
  licenceExpiryDate: d.licenceExpiryDate, salary: d.salary, status: d.status,
  attachment: d.attachment ? { storage: d.attachment.storage, key: d.attachment.key, name: d.attachment.name, size: d.attachment.size, mimeType: d.attachment.mimeType } : null,
});

const lockValue = (k: string, x: unknown): unknown => {
  if (x === undefined || x === null || x === "") return null;
  if (k === "attachment") return (x as { key?: string }).key ?? null;
  if (k === "salary") return Number(x) || 0;
  return x;
};

/** Only imported drivers have fillable blanks; a salary of 0 is blank. */
const fillable = (existing: any, k: string) => existing.codeImport === true && !lockValue(k, existing[k]);

/** Labels of locked fields whose value in `next` differs from the saved driver. */
export function lockedFieldChanges(existing: any, next: DriverData): string[] {
  return LOCKED_DRIVER_FIELDS.filter(([k]) => !fillable(existing, k) && lockValue(k, existing[k]) !== lockValue(k, (next as any)[k])).map(([, label]) => label);
}

/** Query guard for the blanks this update fills, so a simultaneous save cannot replace a value that was just filled in. */
const stillBlank = (existing: any, next: DriverData) =>
  Object.fromEntries(
    LOCKED_DRIVER_FIELDS.filter(([k]) => fillable(existing, k) && lockValue(k, (next as any)[k]))
      .map(([k]) => [k, { $in: k === "salary" ? [null, 0] : [null, ""] }]),
  );

const DETAIL_KEYS = ["driverName", "oldDriverCode", "driverType", "address", "mobileNumber", "accountName", "accountNumber", "ifscCode", "bankName", "licenceNumber", "licenceType", "licenceExpiryDate", "salary", "status"] as const;

/** Resolves the approved project (read-only on RSOP data) and validates the availability block. */
async function checkAvailability(input: unknown, prev?: any) {
  if (keepsForeignAllocation(input, prev, "driver")) return { errors: [] as string[], data: undefined };
  const linked = await linkDriverProject(input);
  const r = validateDriverAvailability(linked.input, new Date(), prev);
  if (linked.error) r.errors.unshift(linked.error);
  return r;
}

/** The highest sequence number among Driver Numbers in the DR-0001 format (0 when there is none). */
export async function highestDriverSeq(): Promise<number> {
  const [r] = await Driver.aggregate([
    { $match: { driverNumber: { $regex: /^DR-\d+$/ } } },
    { $group: { _id: null, max: { $max: { $toLong: { $substrCP: ["$driverNumber", 3, 20] } } } } },
  ]);
  return Number(r?.max ?? 0);
}

/** `imported` is set only by the Driver Code import (never from a request): driver type / mobile may be blank. */
export async function createDriver(input: unknown, username: string, imported?: { driverNumber: string | null }) {
  const v = validateDriver(input, imported ? ["driverType", "mobileNumber"] : []);
  const rawAv = (input as any)?.availability;
  // a driver created without an availability block (older clients) starts as Available Now
  const noAv = rawAv === undefined || rawAv === null;
  // DATA ENTRY MODE: the Driver Code import reads no dates, so "available from" stays blank (to be entered in Edit Driver)
  const av = noAv && imported && dataEntry.enabled
    ? { errors: [] as string[], data: { status: "AVAILABLE" as const, availableFromDate: null, availableFromTime: null, project: null, notAvailable: null } }
    : await checkAvailability(noAv ? { status: "AVAILABLE" } : rawAv);
  const errors = [...v.errors, ...av.errors];
  if (errors.length || !v.data || !av.data) throw new AppError(errors.join("; "), 400);
  const data = v.data;
  const availability = av.data;
  await duplicateCheck(data);
  try {
    const insert = (driverNumber?: string) =>
      Driver.create({
        ...data, ...(imported ? { codeImport: true } : {}), status: data.status ?? "ACTIVE", driverNumber, availability: storedDriverAvailability(availability, undefined, username), createdBy: username, updatedBy: username,
      });
    // every new driver, imported ones included, gets the next sequential Driver Number (a code from an import file is not used)
    const doc: any = await createWithDriverNumber({ highest: highestDriverSeq, insert });
    const empty = Object.fromEntries(DETAIL_KEYS.map((k) => [k, null]));
    await DriverHistory.create({ driver: doc._id, action: "CREATED", username, changes: diffVehicle(empty, { ...data, status: data.status ?? "ACTIVE" } as any, [...DETAIL_KEYS]) });
    const rows = driverAvailabilityHistory(undefined, availability, true);
    if (rows.length) await DriverHistory.insertMany(rows.map((r) => ({ ...r, driver: doc._id, username })));
    return withUrl(doc.toObject());
  } catch (e) {
    throw dupError(e) ?? e;
  }
}

/** The Driver Code typed in for an imported driver who has none. For every other driver the request's value is never read. */
async function enteredCode(existing: any, raw: unknown): Promise<string | null> {
  if (existing.codeImport !== true || existing.driverNumber || typeof raw !== "string" || !raw.trim()) return null;
  const code = raw.replace(/\s+/g, "").toUpperCase();
  if (!/^DR-\d{4,5}$/.test(code)) throw new AppError("Driver Code must be in the DR-1234 format", 400);
  const d: any = await Driver.findOne({ driverNumber: code }).select("driverName").lean();
  if (d) throw new AppError(`Driver Code ${code} already exists (${d.driverName})`, 409);
  return code;
}

/** A saved Driver Number is not editable and is never regenerated. */
const BANK_KEYS = [["accountName", "Account name"], ["accountNumber", "Account number"], ["ifscCode", "IFSC"], ["bankName", "Bank name"]] as const;

/** RBP edits every detail of an onboarded driver except the bank details, which only RSA can change. */
export async function updateDriver(id: string, input: unknown, username: string, role: string = "RSA") {
  if (!validId(id)) throw new AppError("Invalid driver id", 400);
  const existing: any = await Driver.findById(id).lean();
  if (!existing) throw new AppError("Driver not found", 404);
  // Fields left out of the request keep their saved value; fields that are sent are checked against the lock below.
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const v = validateDriver({ ...asInput(existing), ...body }, (["driverType", "mobileNumber"] as const).filter((k) => fillable(existing, k)));
  if (v.errors.length || !v.data) throw new AppError(v.errors.join("; "), 400);
  if (role === "RBP") {
    const bank = BANK_KEYS.filter(([k]) => (existing[k] || null) !== ((v.data as any)[k] || null)).map(([, label]) => label);
    if (bank.length) throw new AppError(`Only RSA can edit the bank details of an onboarded driver. Not allowed: ${bank.join(", ")}`, 403);
  }
  const locked = dataEntry.enabled || role === "RBP" ? [] : lockedFieldChanges(existing, v.data); // DATA ENTRY MODE: every detail can be corrected
  if (locked.length)
    throw new AppError(`Driver details are locked after saving; only bank details can be changed. Not allowed: ${locked.join(", ")}`, 403);
  // an Old Driver Code left as saved is kept exactly as stored and is not re-checked (older data may already share codes)
  const oldKey = (x: unknown) => String(x ?? "").replace(/\s+/g, "").toUpperCase();
  const oldCodeChanged = oldKey(existing.oldDriverCode) !== oldKey(v.data.oldDriverCode);
  const data = { ...v.data, status: v.data.status ?? existing.status, ...(oldCodeChanged ? {} : { oldDriverCode: existing.oldDriverCode ?? null }) };
  const av = await checkAvailability((input as any)?.availability, existing.availability);
  if (av.errors.length) throw new AppError(av.errors.join("; "), 400);
  await duplicateCheck(data, id, oldCodeChanged);
  const avRows = av.data ? driverAvailabilityHistory(existing.availability, av.data) : [];
  const heldBy = existing.availability?.status === "IN_USE" ? existing.availability.project?.allotment : null;
  if (avRows.length && heldBy && (await VehicleAllotment.exists({ _id: heldBy, activeDriver: id })))
    throw new AppError(`This driver is assigned to vehicle ${existing.availability.project.vehicleNo ?? ""} through Vehicle Allotment; use Change Driver or release the allotment there to change the availability`.replace("  ", " "), 409);
  const code = await enteredCode(existing, body.driverNumber);
  const keys = DETAIL_KEYS;
  const norm = (x: unknown) => (x === undefined || x === null ? null : x);
  const same =
    keys.every((k) => norm((existing as any)[k]) === norm((data as any)[k])) &&
    JSON.stringify(norm(existing.attachment ? { ...existing.attachment } : null)) === JSON.stringify(norm(data.attachment));
  if (same && !avRows.length && !code) throw new AppError("No changes to save", 400);
  const detailChanges: Change[] = diffVehicle(existing, data as any, [...keys]);
  if (code) detailChanges.push({ field: "driverNumber", from: null, to: code });
  if ((existing.attachment?.key ?? null) !== (data.attachment?.key ?? null)) detailChanges.push({ field: "attachment", from: existing.attachment?.name ?? null, to: data.attachment?.name ?? null });
  try {
    // availability changes are guarded by its revision: if the scheduler (or another save) changed it meanwhile, nothing is overwritten
    const updated: any = await Driver.findOneAndUpdate(
      { _id: id, ...stillBlank(existing, data), ...(code ? { driverNumber: null } : {}), ...(avRows.length ? { "availability.revision": existing.availability?.revision ?? null } : {}) },
      { $set: { ...data, ...(code ? { driverNumber: code } : {}), licenceNumber: data.licenceNumber, licenceKey: data.licenceKey, updatedBy: username, ...(av.data && avRows.length ? { availability: storedDriverAvailability(av.data as DriverAvailabilityData, existing.availability, username) } : {}) } },
      { returnDocument: "after" },
    ).lean();
    if (!updated) throw new AppError("This driver was changed by someone else (or by the automatic availability update); reload and try again", 409);
    if (detailChanges.length || !same) await DriverHistory.create({ driver: id, action: "UPDATED", username, changes: detailChanges });
    const bk = (x: any) => ({ accountName: x?.accountName ?? null, bankName: x?.bankName ?? null, accountNumber: x?.accountNumber ?? null, ifscCode: x?.ifscCode ?? null });
    await recordBankVersion(id, bk(existing), bk(updated), username);
    if (avRows.length) await DriverHistory.insertMany(avRows.map((r) => ({ ...r, driver: id, username })));
    return withUrl(updated);
  } catch (e) {
    throw dupError(e) ?? e;
  }
}

export async function getDriver(id: string) {
  if (!validId(id)) throw new AppError("Invalid driver id", 400);
  const d: any = await Driver.findById(id).lean();
  if (!d) throw new AppError("Driver not found", 404);
  return withUrl(d);
}

export interface DriverListQuery { projectType?: string; q?: string; availabilityStatus?: string; page?: number; limit?: number }

/** One mass search (driver number, name, mobile, licence number, driver type, project name, trackup / PIF number) combined with the status filter. */
export function driverFilter(q: DriverListQuery) {
  const and: any[] = [];
  const search = searchFilter((q.q ?? "").trim());
  if (search) and.push(search);
  if (q.availabilityStatus && (DRIVER_AVAILABILITY_STATUSES as readonly string[]).includes(q.availabilityStatus)) and.push({ "availability.status": q.availabilityStatus });
  if (asVertical(q.projectType)) and.push({ "availability.project.projectType": q.projectType }); // current assignment
  return and.length ? { $and: and } : {};
}

function searchFilter(raw: string) {
  if (!raw) return null;
  const rx = new RegExp(esc(raw), "i");
  const digits = raw.replace(/\D/g, "");
  const key = raw.toUpperCase().replace(/[\s\-/]/g, "");
  const or: any[] = [
    { driverNumber: rx }, { driverName: rx }, { oldDriverCode: rx }, { licenceNumber: rx },
    { "availability.project.projectName": rx, ...ownProject() }, { "availability.project.trackupNumber": rx, ...ownProject() }, { "availability.project.pifNumber": rx, ...ownProject() },
  ];
  // only a phone-like query searches mobiles: "PIF-00002" must not match every number containing 00002
  if (digits.length >= 2 && /^[\d\s+()-]+$/.test(raw)) {
    const national = digits.length > 10 && digits.startsWith("91") ? digits.slice(2) : digits;
    or.push({ mobileDigits: new RegExp(esc(national)) });
  }
  if (key.length >= 2) or.push({ licenceKey: new RegExp(esc(key), "i") });
  const t = raw.toLowerCase();
  if (t.length >= 3) {
    if ("company driver".includes(t)) or.push({ driverType: "COMPANY_DRIVER" });
    if ("acting driver".includes(t)) or.push({ driverType: "ACTING_DRIVER" });
  }
  return { $or: or };
}

export async function listDrivers(q: DriverListQuery) {
  const limit = Math.min(Math.max(q.limit ?? 10, 1), 100);
  const page = Math.max(q.page ?? 1, 1);
  const filter = driverFilter(q);
  const [items, total] = await Promise.all([
    Driver.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Driver.countDocuments(filter),
  ]);
  return { items: items.map(withUrl), total, page, limit };
}

/** Latest first. */
export async function driverHistory(id: string, asc = false) {
  if (!validId(id)) throw new AppError("Invalid driver id", 400);
  const dir = asc ? 1 : -1;
  return DriverHistory.find({ driver: id }).sort({ createdAt: dir, _id: dir }).lean();
}
