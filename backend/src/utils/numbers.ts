/** Indian financial year (Apr-Mar), evaluated in IST: Apr 2026..Mar 2027 => "2026-27". */
export function financialYear(date: Date = new Date()): string {
  const ist = new Date(date.getTime() + 5.5 * 3600 * 1000);
  const y = ist.getUTCFullYear();
  const start = ist.getUTCMonth() >= 3 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/** At least 5 digits; longer sequences simply grow (99999 -> 100000). */
const pad = (seq: number) => String(seq).padStart(5, "0");

/** The Job Sheet Number the system issues (stored as trackupNumber): JS-00001/2026-27. */
export const formatJobSheetNumber = (seq: number, date?: Date) => `JS-${pad(seq)}/${financialYear(date)}`;
export const formatPifNumber = (seq: number) => `PIF-${pad(seq)}`;
