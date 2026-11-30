import { Counter } from "../models/RsaPayment.js";
import { financialYear, formatJobSheetNumber, formatPifNumber } from "../utils/numbers.js";

/**
 * The one place Job Sheet and PIF numbers come from: an atomic $inc on the counters collection, so simultaneous requests can
 * never be handed the same value. Job Sheet numbers count per financial year (IST, from 1 April); PIF numbers never restart.
 * A value taken by a request that then fails is not reused.
 */
async function next(key: string): Promise<number> {
  const c = (await Counter.findOneAndUpdate({ _id: key }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: "after" }).lean()) as unknown as { seq: number };
  return c.seq;
}

export const nextJobSheetNumber = async (now: Date = new Date()) => formatJobSheetNumber(await next(`jobsheet:${financialYear(now)}`), now);
export const nextPifNumber = async () => formatPifNumber(await next("pif"));
