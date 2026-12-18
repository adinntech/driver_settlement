import { Driver, DriverBankVersion, DriverHistory } from "../models/Driver.js";
import { AppError } from "../utils/AppError.js";
import { BANK_FIELDS, maskAccount, validateBank, type BankData } from "../validators/driverBank.validator.js";
import { diffVehicle } from "../validators/vehicle.validator.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
const validId = (id: string) => /^[a-f0-9]{24}$/i.test(id);
const bankOf = (d: any): BankData => ({ accountName: d?.accountName ?? null, bankName: d?.bankName ?? null, accountNumber: d?.accountNumber ?? null, ifscCode: d?.ifscCode ?? null });
const view = (v: any) => ({ version: v.version, values: bankOf(v.values), previous: v.previous ? bankOf(v.previous) : null, changes: v.changes ?? [], editedBy: v.editedBy, reason: v.reason ?? null, createdAt: v.createdAt });

/**
 * Records one bank-detail change as a new immutable version (never overwrites one). The first change also writes the record as
 * onboarded as version 1. Called after the driver itself was updated with a guard on the old values.
 */
export async function recordBankVersion(driverId: unknown, before: BankData, after: BankData, username: string, reason?: string) {
  const changes = diffVehicle(before as any, after as any, [...BANK_FIELDS]);
  if (!changes.length) return null;
  let last: any = await DriverBankVersion.findOne({ driver: driverId }).sort({ version: -1 }).lean();
  if (!last) {
    await DriverBankVersion.create({ driver: driverId, version: 1, values: before, previous: null, changes: [], editedBy: "Original record" });
    last = { version: 1 };
  }
  const row = await DriverBankVersion.create({ driver: driverId, version: last.version + 1, values: after, previous: before, changes, editedBy: username, reason });
  return row;
}

/** RSA edit of the four bank fields only; the previous values stay in the version history. */
export async function rsaUpdateDriverBank(id: string, input: unknown, username: string) {
  if (!validId(id)) throw new AppError("Invalid driver id", 400);
  const v = validateBank(input);
  if (v.errors.length || !v.data) throw new AppError(v.errors.join("; "), 400);
  const d: any = await Driver.findById(id).select("accountName bankName accountNumber ifscCode").lean();
  if (!d) throw new AppError("Driver not found", 404);
  const before = bankOf(d);
  if (!diffVehicle(before as any, v.data as any, [...BANK_FIELDS]).length) throw new AppError("No changes to save", 400);
  // guarded on the values read above: a simultaneous edit makes this one fail instead of overwriting it
  const upd = await Driver.findOneAndUpdate(
    { _id: id, accountName: before.accountName, bankName: before.bankName, accountNumber: before.accountNumber, ifscCode: before.ifscCode },
    { $set: { ...v.data, updatedBy: username } }, { returnDocument: "after" },
  ).lean();
  if (!upd) throw new AppError("The bank details were changed by someone else; reload and try again", 409);
  const row: any = await recordBankVersion(id, before, v.data, username, typeof (input as any)?.reason === "string" ? (input as any).reason.trim().slice(0, 200) || undefined : undefined);
  const shown = row.changes.map((c: any) => (c.field === "accountNumber" ? { ...c, from: maskAccount(c.from as string | null), to: maskAccount(c.to as string | null) } : c));
  await DriverHistory.create({ driver: id, action: "BANK_UPDATED", username, changes: shown, reason: `Bank details version ${row.version}` });
  return { bank: bankOf(upd), versions: await bankVersions(id) };
}

/** Newest first. A driver never edited has no versions: its current record is the only one. */
export async function bankVersions(id: string) {
  if (!validId(id)) throw new AppError("Invalid driver id", 400);
  const rows: any[] = await DriverBankVersion.find({ driver: id }).sort({ version: -1 }).lean();
  return rows.map(view);
}
