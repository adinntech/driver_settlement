import { DRIVER_STATUSES, DRIVER_TYPES, type DriverType } from "../models/Driver.js";
import { normalizeIndianPhone } from "../utils/phone.js";
import { realDate } from "./availability.validator.js";
import { parseAttachments } from "./allotment.validator.js";
import type { Attachment } from "../services/storage.service.js";

type Obj = Record<string, unknown>;
const blank = (v: unknown) => v === undefined || v === null || (typeof v === "string" && v.trim() === "");
// eslint-disable-next-line no-control-regex -- intentionally rejects control characters in free text
const SAFE_TEXT = /^[^<>\u0000-\u001f\u007f]+$/u;
const NAME = /^\p{L}[\p{L} .'-]*$/u;

export interface DriverData {
  driverName: string;
  oldDriverCode: string | null; // optional; upper case, spaces removed
  driverType: DriverType | null; // null only when allowed to be blank (see validateDriver)
  address: string | null;
  mobileNumber: string | null;
  mobileDigits: string | null;
  accountName: string | null;
  accountNumber: string | null;
  ifscCode: string | null;
  bankName: string | null;
  licenceNumber: string | null;
  licenceKey: string | null;
  licenceType: string | null;
  licenceExpiryDate: string | null;
  attachment: Attachment | null;
  salary: number;
  status?: "ACTIVE" | "INACTIVE";
}

/** Licence number without spaces, hyphens and slashes, upper case. */
export const licenceKeyOf = (raw: string): string => raw.toUpperCase().replace(/[\s\-/]/g, "");

/** Validates a driver form. The Driver Number is never read from the input: it is generated (and kept) by the server. */
export function validateDriver(input: unknown, mayBeBlank: readonly ("driverType" | "mobileNumber")[] = []): { errors: string[]; data: DriverData | null } {
  const b = (input && typeof input === "object" ? input : {}) as Obj;
  const errors: string[] = [];
  const text = (k: string, label: string, max: number): string | null => {
    if (blank(b[k])) return null;
    if (typeof b[k] !== "string") {
      errors.push(`${label} is invalid`);
      return null;
    }
    const t = (b[k] as string).trim().replace(/\s+/g, " ");
    if (t.length > max) errors.push(`${label} is too long (max ${max})`);
    else if (!SAFE_TEXT.test(t)) errors.push(`${label} contains invalid characters`);
    return t;
  };

  let driverName: string | null = null;
  if (blank(b.driverName)) errors.push("Driver name is required");
  else {
    driverName = text("driverName", "Driver name", 80);
    if (driverName && (driverName.length < 2 || !NAME.test(driverName))) errors.push("Driver name may contain letters, spaces, dots, apostrophes and hyphens only");
  }

  let oldDriverCode: string | null = null;
  if (!blank(b.oldDriverCode)) {
    if (typeof b.oldDriverCode !== "string") errors.push("Old Driver Code is invalid");
    else {
      const t = b.oldDriverCode.replace(/\s+/g, "").toUpperCase();
      if (t.length > 30) errors.push("Old Driver Code is too long (max 30)");
      else if (!SAFE_TEXT.test(t)) errors.push("Old Driver Code contains invalid characters");
      else oldDriverCode = t;
    }
  }

  let driverType: DriverType | null = null;
  if (blank(b.driverType)) { if (!mayBeBlank.includes("driverType")) errors.push("Driver type is required"); }
  else if (!DRIVER_TYPES.includes(b.driverType as DriverType)) errors.push("Driver type must be Company Driver or Acting Driver");
  else driverType = b.driverType as DriverType;

  let mobileNumber: string | null = null;
  if (blank(b.mobileNumber)) { if (!mayBeBlank.includes("mobileNumber")) errors.push("Mobile number is required"); }
  else {
    mobileNumber = normalizeIndianPhone(b.mobileNumber);
    if (!mobileNumber) errors.push("Mobile number must be a valid 10-digit Indian mobile number (+91)");
  }

  const address = text("address", "Address", 200);
  const accountName = text("accountName", "Account name", 80);
  const bankName = text("bankName", "Bank name", 80);
  const licenceType = text("licenceType", "Licence type", 40);

  let accountNumber: string | null = null;
  if (!blank(b.accountNumber)) {
    const t = String(b.accountNumber).trim();
    if (!/^[0-9]{6,20}$/.test(t)) errors.push("Account number must be 6 to 20 digits");
    else accountNumber = t;
  }
  let ifscCode: string | null = null;
  if (!blank(b.ifscCode)) {
    const t = String(b.ifscCode).trim().toUpperCase();
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(t)) errors.push("IFSC code is not valid (e.g. SBIN0001234)");
    else ifscCode = t;
  }
  let licenceNumber: string | null = null;
  let licenceKey: string | null = null;
  if (!blank(b.licenceNumber)) {
    const raw = String(b.licenceNumber).trim();
    const key = licenceKeyOf(raw);
    if (!/^[A-Z0-9]{8,20}$/.test(key) || !/[0-9]/.test(key) || !/[A-Z]/.test(key)) errors.push("Licence number is not valid (e.g. TN0720110012345)");
    else {
      licenceNumber = raw.toUpperCase().replace(/\s+/g, " ");
      licenceKey = key;
    }
  }
  let licenceExpiryDate: string | null = null;
  if (!blank(b.licenceExpiryDate)) {
    if (!realDate(b.licenceExpiryDate)) errors.push("Licence expiry date must be a valid date (YYYY-MM-DD)");
    else licenceExpiryDate = b.licenceExpiryDate as string;
  }
  let salary = 0;
  if (!blank(b.salary)) {
    const n = Number(b.salary);
    if (!Number.isFinite(n) || n < 0 || n > 9_999_999.99) errors.push("Salary must be a number between 0 and 9999999.99");
    else salary = Math.round(n * 100) / 100;
  }
  let attachment: Attachment | null = null;
  if (b.attachment !== undefined && b.attachment !== null) {
    const list = parseAttachments([b.attachment], errors);
    attachment = list[0] ?? null;
  }
  let status: "ACTIVE" | "INACTIVE" | undefined;
  if (!blank(b.status)) {
    if (!(DRIVER_STATUSES as readonly string[]).includes(String(b.status))) errors.push("Status must be Active or Inactive");
    else status = b.status as "ACTIVE" | "INACTIVE";
  }

  if (errors.length || !driverName) return { errors, data: null };
  return {
    errors,
    data: {
      driverName, oldDriverCode, driverType, address, mobileNumber, mobileDigits: mobileNumber ? mobileNumber.replace(/\D/g, "").slice(2) : null, accountName, accountNumber, ifscCode,
      bankName, licenceNumber, licenceKey, licenceType, licenceExpiryDate, attachment, salary, ...(status ? { status } : {}),
    },
  };
}
